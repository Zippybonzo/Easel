import { badRequest, conflict, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, eq } from "drizzle-orm";
import { fetchGuildAsBot, guildIconUrl } from "../auth/discord";
import { all, db, first } from "../db/client";
import { workspace, workspaceMembers, workspaceQuotas, workspaceRequests } from "../db/schema";
import { enqueue } from "../queue/producer";
import { type PlatformAdminContext, auditEntry } from "../tenancy/platform";
import { defaultQuotas, defaultSettings, invalidateWorkspace } from "../tenancy/workspaces";
import { assertSlugFree, nameSchema, slugSchema } from "./workspaces";

export const requestStatuses = ["pending", "approved", "rejected", "withdrawn"] as const;
export type RequestStatus = (typeof requestStatuses)[number];

export async function listRequests(status: RequestStatus) {
  return all<{
    id: string;
    discord_guild_id: string | null;
    guild_name: string | null;
    guild_icon: string | null;
    requested_by: string;
    requester_relation: string | null;
    requested_name: string;
    requested_slug: string;
    message: string | null;
    status: string;
    review_note: string | null;
    reviewed_at: string | null;
    workspace_id: string | null;
    created_at: string;
    username: string | null;
    global_name: string | null;
  }>(
    `SELECT r.id, r.discord_guild_id, r.guild_name, r.guild_icon, r.requested_by, r.requester_relation,
            r.requested_name, r.requested_slug, r.message, r.status, r.review_note, r.reviewed_at,
            r.workspace_id, r.created_at, u.username, u.global_name
     FROM workspace_requests r LEFT JOIN users u ON u.id = r.requested_by
     WHERE r.status = ? ORDER BY r.created_at DESC LIMIT 200`,
    [status],
  );
}

export async function pendingRequestCount(): Promise<number> {
  const row = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM workspace_requests WHERE status = 'pending'",
  );
  return row?.n ?? 0;
}

async function pendingRequest(id: string) {
  const request = await db().query.workspaceRequests.findFirst({
    where: eq(workspaceRequests.id, id),
  });
  if (!request) throw notFound();
  if (request.status !== "pending") throw conflict("This request has already been handled");
  return request;
}

export async function approveRequest(
  actor: PlatformAdminContext,
  id: string,
  override: { name?: string; slug?: string },
  ip: string | null,
): Promise<{ workspaceId: string; slug: string }> {
  const request = await pendingRequest(id);
  const name = nameSchema.parse(override.name ?? request.requestedName);
  const slug = slugSchema.parse(override.slug ?? request.requestedSlug);
  const guildId = request.discordGuildId;
  const guild = guildId ? await fetchGuildAsBot(guildId) : null;
  if (guildId && !guild) throw badRequest("The Easel bot is not in that Discord server");
  await assertSlugFree(slug);
  if (
    guildId &&
    (await first<{ id: string }>("SELECT id FROM workspace WHERE discord_guild_id = ?", [guildId]))
  )
    throw conflict("A workspace already exists for that Discord server");

  const workspaceId = newId();
  const now = nowIso();
  const owner = !guildId || request.requesterRelation === "owner";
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
          createdBy: actor.user.id,
          createdAt: now,
          updatedAt: now,
        }),
      db()
        .insert(workspaceQuotas)
        .values({
          workspaceId,
          ...defaultQuotas(),
          updatedBy: actor.user.id,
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
      db()
        .update(workspaceRequests)
        .set({
          status: "approved",
          reviewedBy: actor.user.id,
          reviewedAt: now,
          workspaceId,
          updatedAt: now,
        })
        .where(and(eq(workspaceRequests.id, id), eq(workspaceRequests.status, "pending"))),
      auditEntry(actor, {
        action: "request.approve",
        targetType: "workspace_request",
        targetId: id,
        workspaceId,
        metadata: { guildId, name, slug },
        ipHash: ip,
      }),
    ] as [any, ...any[]]);
  } catch (error) {
    if (
      String(error instanceof Error ? `${error.message} ${error.cause}` : error).includes("UNIQUE")
    )
      throw conflict("That address or Discord server is already in use");
    throw error;
  }
  invalidateWorkspace();
  if (guildId) await enqueue({ type: "sync_workspace", workspaceId });
  return { workspaceId, slug };
}

export async function rejectRequest(
  actor: PlatformAdminContext,
  id: string,
  note: string,
  ip: string | null,
): Promise<void> {
  await pendingRequest(id);
  const now = nowIso();
  await db().batch([
    db()
      .update(workspaceRequests)
      .set({
        status: "rejected",
        reviewedBy: actor.user.id,
        reviewedAt: now,
        reviewNote: note,
        updatedAt: now,
      })
      .where(and(eq(workspaceRequests.id, id), eq(workspaceRequests.status, "pending"))),
    auditEntry(actor, {
      action: "request.reject",
      targetType: "workspace_request",
      targetId: id,
      reason: note,
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
}
