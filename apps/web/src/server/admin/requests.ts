import { AppError, badRequest, conflict, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import type { z } from "zod";
import { fetchGuildAsBot, guildIconUrl } from "../auth/discord";
import { all, db, first, raw, run } from "../db/client";
import { LIKE_ESCAPE, likeContains } from "../db/like";
import { workspace, workspaceMembers, workspaceQuotas, type workspaceRequests } from "../db/schema";
import { dmRequester, notifyPlatform, settleRequestNotifications } from "../notifications/platform";
import { enqueue } from "../queue/producer";
import { type PlatformAdminContext, auditEntry } from "../tenancy/platform";
import { defaultQuotas, defaultSettings, invalidateWorkspace } from "../tenancy/workspaces";
import { nameSchema, type quotaSchema, slugSchema } from "./workspaces";

export const requestStatuses = ["pending", "approved", "rejected", "withdrawn"] as const;
export type RequestStatus = (typeof requestStatuses)[number];

export type AdminRequestRow = {
  id: string;
  discord_guild_id: string | null;
  guild_name: string | null;
  guild_icon: string | null;
  requested_by: string;
  requester_relation: string | null;
  requested_name: string;
  requested_slug: string;
  message: string | null;
  status: RequestStatus;
  review_note: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  reviewer_name: string | null;
  workspace_id: string | null;
  workspace_slug: string | null;
  created_at: string;
  username: string | null;
  global_name: string | null;
  avatar_url: string | null;
  /** Workspaces this person already belongs to (active memberships), as context for review. */
  requester_workspaces: number;
  /** Whether the requested address is still free (another workspace may have taken it since). */
  slug_free: number;
};

export async function listRequests(status: RequestStatus, q?: string): Promise<AdminRequestRow[]> {
  const params: unknown[] = [status];
  let search = "";
  const term = q?.trim();
  if (term) {
    search = `AND (r.requested_name LIKE ? ${LIKE_ESCAPE} OR r.requested_slug LIKE ? ${LIKE_ESCAPE}
                   OR r.guild_name LIKE ? ${LIKE_ESCAPE} OR u.username LIKE ? ${LIKE_ESCAPE}
                   OR u.global_name LIKE ? ${LIKE_ESCAPE})`;
    const like = likeContains(term);
    params.push(like, like, like, like, like);
  }
  return all<AdminRequestRow>(
    `SELECT r.id, r.discord_guild_id, r.guild_name, r.guild_icon, r.requested_by, r.requester_relation,
            r.requested_name, r.requested_slug, r.message, r.status, r.review_note, r.reviewed_at,
            r.reviewed_by, COALESCE(rv.global_name, rv.username) AS reviewer_name,
            r.workspace_id, w.slug AS workspace_slug, r.created_at,
            u.username, u.global_name, u.avatar_url,
            (SELECT COUNT(*) FROM workspace_members m WHERE m.user_id = r.requested_by AND m.status = 'active') AS requester_workspaces,
            NOT EXISTS (SELECT 1 FROM workspace x WHERE x.slug = r.requested_slug) AS slug_free
     FROM workspace_requests r
     LEFT JOIN users u ON u.id = r.requested_by
     LEFT JOIN users rv ON rv.id = r.reviewed_by
     LEFT JOIN workspace w ON w.id = r.workspace_id
     WHERE r.status = ? ${search}
     ORDER BY ${status === "pending" ? "r.created_at ASC" : "COALESCE(r.reviewed_at, r.updated_at) DESC"}
     LIMIT 200`,
    params,
  );
}

export async function requestCounts(): Promise<Record<RequestStatus, number>> {
  const rows = await all<{ status: RequestStatus; n: number }>(
    "SELECT status, COUNT(*) AS n FROM workspace_requests GROUP BY status",
  );
  const out = { pending: 0, approved: 0, rejected: 0, withdrawn: 0 };
  for (const r of rows) if (r.status in out) out[r.status] = r.n;
  return out;
}

export async function pendingRequestCount(): Promise<number> {
  const row = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM workspace_requests WHERE status = 'pending'",
  );
  return row?.n ?? 0;
}

type RequestRecord = typeof workspaceRequests.$inferSelect;

async function loadRequest(id: string): Promise<RequestRecord> {
  const request = await db().query.workspaceRequests.findFirst({
    where: (t, { eq }) => eq(t.id, id),
  });
  if (!request) throw notFound("Request not found");
  return request;
}

/** Why a request can't be acted on any more, in words that say who got there first. */
async function alreadyHandled(request: RequestRecord): Promise<AppError> {
  const reviewer = request.reviewedBy
    ? await first<{ name: string }>(
        "SELECT COALESCE(global_name, username) AS name FROM users WHERE id = ?",
        [request.reviewedBy],
      )
    : null;
  const by = reviewer?.name ? ` by ${reviewer.name}` : "";
  const message =
    request.status === "withdrawn"
      ? "The requester withdrew this request"
      : request.status === "approved"
        ? request.reviewedBy
          ? `Already approved${by}`
          : "Already approved automatically"
        : request.status === "rejected"
          ? `Already declined${by}`
          : "This request has already been handled";
  return new AppError("conflict", message, { reason: "handled", status: request.status });
}

const slugTaken = (slug: string) =>
  new AppError("conflict", `The address /w/${slug} was taken in the meantime. Pick another one.`, {
    reason: "slug_taken",
  });

export type ApproveOverride = {
  name?: string;
  slug?: string;
  quotas?: z.infer<typeof quotaSchema>;
};

/**
 * Turns a pending request into a workspace. The request is claimed first with a conditional
 * update, so two admins approving at once, or the requester withdrawing meanwhile, can only
 * ever produce one outcome; if creating the workspace then fails, the claim is released.
 * `actor` is null for an automatic approval.
 */
export async function approveRequest(
  actor: PlatformAdminContext | null,
  id: string,
  override: ApproveOverride,
  ip: string | null,
): Promise<{ workspaceId: string; slug: string; name: string }> {
  const request = await loadRequest(id);
  if (request.status !== "pending") throw await alreadyHandled(request);
  const name = nameSchema.parse(override.name ?? request.requestedName);
  const slug = slugSchema.parse(override.slug ?? request.requestedSlug);
  const guildId = request.discordGuildId;
  const guild = guildId ? await fetchGuildAsBot(guildId) : null;
  if (guildId && !guild)
    throw badRequest(
      "The Easel bot is no longer in that Discord server. Ask the requester to add it again.",
    );
  if (await first("SELECT 1 AS x FROM workspace WHERE slug = ?", [slug])) throw slugTaken(slug);
  if (
    await first(
      "SELECT 1 AS x FROM workspace_requests WHERE requested_slug = ? AND status = 'pending' AND id <> ?",
      [slug, id],
    )
  )
    throw conflict(`Another pending request already asks for /w/${slug}`);
  if (
    guildId &&
    (await first<{ id: string }>("SELECT id FROM workspace WHERE discord_guild_id = ?", [guildId]))
  )
    throw conflict("A workspace already exists for that Discord server");

  const workspaceId = newId();
  const now = nowIso();
  const claim = await raw()
    .prepare(
      `UPDATE workspace_requests SET status = 'approved', reviewed_by = ?, reviewed_at = ?,
              workspace_id = ?, updated_at = ?
       WHERE id = ? AND status = 'pending'`,
    )
    .bind(actor?.user.id ?? null, now, workspaceId, now, id)
    .run();
  if (!claim.meta?.changes) throw await alreadyHandled(await loadRequest(id));

  const owner = !guildId || request.requesterRelation === "owner";
  const quotas = override.quotas ?? defaultQuotas();
  try {
    await db().batch([
      db()
        .insert(workspace)
        .values({
          id: workspaceId,
          name,
          slug,
          settingsJson: defaultSettings(),
          discordGuildId: guildId,
          discordGuildName: guild?.name ?? null,
          discordGuildIcon: guild ? guildIconUrl(guild) : null,
          status: "active",
          isDefault: 0,
          createdBy: actor?.user.id ?? request.requestedBy,
          createdAt: now,
          updatedAt: now,
        }),
      db()
        .insert(workspaceQuotas)
        .values({
          workspaceId,
          ...quotas,
          custom: override.quotas ? 1 : 0,
          updatedBy: actor?.user.id ?? null,
          createdAt: now,
          updatedAt: now,
        }),
      db()
        .insert(workspaceMembers)
        .values({
          workspaceId,
          userId: request.requestedBy,
          role: owner ? "owner" : "admin",
          roleSource: !guildId ? "manual" : owner ? "guild_owner" : "guild_permission",
          status: "active",
          source: guildId ? "discord" : "link",
          discordRolesJson: [],
          joinedAt: now,
          createdAt: now,
          updatedAt: now,
        }),
      auditEntry(actor, {
        action: "request.approve",
        targetType: "workspace_request",
        targetId: id,
        workspaceId,
        metadata: {
          guildId,
          name,
          slug,
          ...(actor ? {} : { automatic: true }),
          ...(override.quotas ? { quotas: override.quotas } : {}),
        },
        ipHash: ip,
      }),
    ] as [any, ...any[]]);
  } catch (error) {
    await run(
      `UPDATE workspace_requests SET status = 'pending', reviewed_by = NULL, reviewed_at = NULL,
              workspace_id = NULL, updated_at = ?
       WHERE id = ? AND workspace_id = ?`,
      [nowIso(), id, workspaceId],
    );
    if (
      String(error instanceof Error ? `${error.message} ${error.cause}` : error).includes("UNIQUE")
    )
      throw guildId
        ? conflict("That address or Discord server was taken in the meantime")
        : slugTaken(slug);
    throw error;
  }
  invalidateWorkspace();
  if (guildId) await enqueue({ type: "sync_workspace", workspaceId });
  await settleRequestNotifications(id);
  await notifyPlatform([request.requestedBy], {
    kind: "workspace_approved",
    payload: { requestId: id, workspaceId, name, slug, ...(actor ? {} : { automatic: true }) },
  });
  dmRequester(
    request.requestedBy,
    "workspace_approved",
    `Your Easel workspace “${name}” is ready. Open it at /w/${slug}.`,
  );
  return { workspaceId, slug, name };
}

export async function rejectRequest(
  actor: PlatformAdminContext,
  id: string,
  note: string,
  ip: string | null,
): Promise<void> {
  const request = await loadRequest(id);
  if (request.status !== "pending") throw await alreadyHandled(request);
  const now = nowIso();
  const claim = await raw()
    .prepare(
      `UPDATE workspace_requests SET status = 'rejected', reviewed_by = ?, reviewed_at = ?,
              review_note = ?, updated_at = ?
       WHERE id = ? AND status = 'pending'`,
    )
    .bind(actor.user.id, now, note, now, id)
    .run();
  if (!claim.meta?.changes) throw await alreadyHandled(await loadRequest(id));
  await db().batch([
    auditEntry(actor, {
      action: "request.reject",
      targetType: "workspace_request",
      targetId: id,
      reason: note,
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
  await settleRequestNotifications(id);
  await notifyPlatform([request.requestedBy], {
    kind: "workspace_declined",
    payload: { requestId: id, name: request.requestedName, slug: request.requestedSlug, note },
  });
  dmRequester(
    request.requestedBy,
    "workspace_declined",
    `Your request for the Easel workspace “${request.requestedName}” was declined: ${note}`,
  );
}
