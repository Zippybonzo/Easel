import { AppError, badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, desc, eq } from "drizzle-orm";
import { approveRequest } from "../admin/requests";
import { env } from "../cf";
import { all, db, first, raw } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { workspaceRequests } from "../db/schema";
import {
  notifyPlatform,
  platformAdminUserIds,
  settleRequestNotifications,
} from "../notifications/platform";
import { botInGuild } from "./bot";
import { tenancyEnabled } from "./flags";
import { getAutoApprove } from "./platform-settings";
import { type ManagedGuild, managedGuildsKey } from "./sync";

export const RESERVED_SLUGS = [
  "admin",
  "api",
  "w",
  "p",
  "f",
  "login",
  "welcome",
  "invite",
  "settings",
  "auth",
  "join",
] as const;

export type SlugCheck =
  | { available: true }
  | { available: false; reason: "format" | "reserved" | "taken" | "pending"; message: string };

/** What the request form shows under the address as it is typed. */
export async function checkSlug(raw: string): Promise<SlugCheck> {
  const slug = raw.trim().toLowerCase();
  if (!SLUG_PATTERN.test(slug))
    return {
      available: false,
      reason: "format",
      message: "Use 3 to 40 lowercase letters, numbers or hyphens.",
    };
  if ((RESERVED_SLUGS as readonly string[]).includes(slug))
    return { available: false, reason: "reserved", message: "That address is reserved." };
  if (await first("SELECT 1 AS x FROM workspace WHERE slug = ?", [slug]))
    return { available: false, reason: "taken", message: "That address is taken." };
  if (
    await first(
      "SELECT 1 AS x FROM workspace_requests WHERE requested_slug = ? AND status = 'pending'",
      [slug],
    )
  )
    return {
      available: false,
      reason: "pending",
      message: "Someone has already asked for that address.",
    };
  return { available: true };
}

export const SLUG_PATTERN = /^[a-z0-9-]{3,40}$/;
export const MAX_PENDING_PER_USER = 3;

export type WorkspaceRequestRecord = typeof workspaceRequests.$inferSelect;

export async function readManagedGuilds(userId: string): Promise<ManagedGuild[] | null> {
  const raw = await env().SESSIONS.get(managedGuildsKey(userId), "json");
  return Array.isArray(raw) ? (raw as ManagedGuild[]) : null;
}

export function validateSlug(slug: string): void {
  if (!SLUG_PATTERN.test(slug))
    throw badRequest("Use 3 to 40 lowercase letters, numbers or hyphens for the address");
  if ((RESERVED_SLUGS as readonly string[]).includes(slug))
    throw badRequest("That address is reserved");
}

export async function slugAvailable(slug: string): Promise<boolean> {
  const taken = await first(
    `SELECT 1 AS x FROM workspace WHERE slug = ?
     UNION ALL SELECT 1 FROM workspace_requests WHERE requested_slug = ? AND status = 'pending'`,
    [slug, slug],
  );
  return !taken;
}

export async function createWorkspaceRequest(
  userId: string,
  input: { guildId: string | null; name: string; slug: string; message?: string | null },
): Promise<WorkspaceRequestRecord> {
  if (!tenancyEnabled()) throw forbidden("New workspaces are not open yet");
  const slug = input.slug.trim().toLowerCase();
  validateSlug(slug);
  const guild = input.guildId ? await requestableGuild(userId, input.guildId) : null;
  if (!(await slugAvailable(slug)))
    throw new AppError("conflict", "That address is taken. Try another one.", {
      reason: "slug_taken",
    });
  const pending = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM workspace_requests WHERE requested_by = ? AND status = 'pending'",
    [userId],
  );
  if ((pending?.n ?? 0) >= MAX_PENDING_PER_USER)
    throw badRequest(
      "You already have three requests waiting for review. Withdraw one to ask for another.",
    );

  const now = nowIso();
  const id = newId();
  try {
    await db()
      .insert(workspaceRequests)
      .values({
        id,
        discordGuildId: guild?.id ?? null,
        guildName: guild?.name ?? null,
        guildIcon: guild?.icon ?? null,
        requestedBy: userId,
        requesterRelation: guild?.relation ?? null,
        requestedName: input.name.trim(),
        requestedSlug: slug,
        message: input.message?.trim() || null,
        status: "pending",
        createdAt: now,
        updatedAt: now,
      });
  } catch {
    throw conflict("There is already a pending request for that server");
  }

  if (!guild && (await autoApprovable(userId))) {
    try {
      await approveRequest(null, id, {}, null);
    } catch {
      // Left for a person to review, like any other request.
    }
  }
  const created = (await db().query.workspaceRequests.findFirst({
    where: eq(workspaceRequests.id, id),
  })) as WorkspaceRequestRecord;
  if (created.status === "pending") {
    const requester = await first<{ name: string }>(
      "SELECT COALESCE(global_name, username) AS name FROM users WHERE id = ?",
      [userId],
    );
    await notifyPlatform(
      (await platformAdminUserIds()).filter((admin) => admin !== userId),
      {
        kind: "workspace_request",
        actorId: userId,
        payload: {
          requestId: id,
          name: created.requestedName,
          slug: created.requestedSlug,
          guildName: created.guildName,
          message: created.message,
          requester: requester?.name ?? null,
        },
      },
    );
  }
  return created;
}

/** Whether the platform approves this person's next server-less request without a review. */
async function autoApprovable(userId: string): Promise<boolean> {
  const setting = await getAutoApprove();
  if (!setting.enabled) return false;
  const owned = await first<{ n: number }>(
    `SELECT COUNT(*) AS n FROM workspace_requests r JOIN workspace w ON w.id = r.workspace_id
     WHERE r.requested_by = ? AND r.status = 'approved' AND w.status <> 'deleted'`,
    [userId],
  );
  return (owned?.n ?? 0) < setting.maxPerPerson;
}

async function requestableGuild(userId: string, guildId: string): Promise<ManagedGuild> {
  const managed = await readManagedGuilds(userId);
  if (!managed) throw badRequest("Sign in again so Easel can read your Discord servers");
  const guild = managed.find((g) => g.id === guildId);
  if (!guild) throw forbidden("You need to own or manage that Discord server");
  if (!(await botInGuild(guild.id))) throw badRequest("Add the Easel bot to that server first");
  if (await first("SELECT 1 AS x FROM workspace WHERE discord_guild_id = ?", [guild.id]))
    throw conflict("That server already has a workspace");
  if (
    await first(
      "SELECT 1 AS x FROM workspace_requests WHERE discord_guild_id = ? AND status = 'pending'",
      [guild.id],
    )
  )
    throw conflict("There is already a pending request for that server");
  return guild;
}

export function listUserRequests(userId: string): Promise<WorkspaceRequestRecord[]> {
  return db()
    .select()
    .from(workspaceRequests)
    .where(eq(workspaceRequests.requestedBy, userId))
    .orderBy(desc(workspaceRequests.createdAt))
    .limit(50);
}

/** A person's own request as the switcher and /welcome show it. */
export type MyRequest = {
  id: string;
  name: string;
  slug: string;
  guildName: string | null;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  reviewNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
  /** The workspace an approved request became, as it is now. */
  workspace: { id: string; slug: string; name: string; status: string } | null;
};

/** Pending requests, and answers from the last 30 days; withdrawn ones are left out. */
export async function myRequests(userId: string): Promise<MyRequest[]> {
  const rows = await all<{
    id: string;
    requested_name: string;
    requested_slug: string;
    guild_name: string | null;
    status: MyRequest["status"];
    review_note: string | null;
    created_at: string;
    reviewed_at: string | null;
    ws_id: string | null;
    ws_slug: string | null;
    ws_name: string | null;
    ws_status: string | null;
  }>(
    `SELECT r.id, r.requested_name, r.requested_slug, r.guild_name, r.status, r.review_note,
            r.created_at, r.reviewed_at, w.id AS ws_id, w.slug AS ws_slug, w.name AS ws_name,
            w.status AS ws_status
     FROM workspace_requests r LEFT JOIN workspace w ON w.id = r.workspace_id
     WHERE r.requested_by = ? AND r.status <> 'withdrawn'
       AND (r.status = 'pending' OR COALESCE(r.reviewed_at, r.updated_at) >= ?)
     ORDER BY r.created_at DESC LIMIT 20`,
    [userId, new Date(Date.now() - 30 * 86_400_000).toISOString()],
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.requested_name,
    slug: r.requested_slug,
    guildName: r.guild_name,
    status: r.status,
    reviewNote: r.review_note,
    createdAt: r.created_at,
    reviewedAt: r.reviewed_at,
    workspace:
      r.ws_id && r.ws_slug && r.ws_name && r.ws_status
        ? { id: r.ws_id, slug: r.ws_slug, name: r.ws_name, status: r.ws_status }
        : null,
  }));
}

export async function withdrawRequest(userId: string, id: string): Promise<void> {
  const row = await db().query.workspaceRequests.findFirst({
    where: and(eq(workspaceRequests.id, id), eq(workspaceRequests.requestedBy, userId)),
  });
  if (!row) throw notFound("Request not found");
  const handled =
    row.status === "approved"
      ? "This request was approved already. Your workspace is ready."
      : row.status === "rejected"
        ? "This request was already declined"
        : "This request was already withdrawn";
  if (row.status !== "pending") throw conflict(handled);
  // Conditional, so a withdrawal and an approval at the same moment can't both happen.
  const res = await raw()
    .prepare(
      "UPDATE workspace_requests SET status = 'withdrawn', updated_at = ? WHERE id = ? AND status = 'pending'",
    )
    .bind(nowIso(), id)
    .run();
  if (!res.meta?.changes) {
    const now = await db().query.workspaceRequests.findFirst({
      where: eq(workspaceRequests.id, id),
    });
    throw conflict(
      now?.status === "approved"
        ? "This request was approved already. Your workspace is ready."
        : "This request was already declined",
    );
  }
  await settleRequestNotifications(id);
}

export type GuildWorkspace = {
  id: string;
  slug: string;
  name: string;
  discord_guild_id: string;
  status: string;
};

export async function workspacesForGuildIds(guildIds: string[]): Promise<GuildWorkspace[]> {
  const out: GuildWorkspace[] = [];
  for (const slice of chunked(guildIds))
    out.push(
      ...(await all<GuildWorkspace>(
        `SELECT id, slug, name, discord_guild_id, status FROM workspace
         WHERE status <> 'deleted' AND discord_guild_id IN (${placeholders(slice)})`,
        slice,
      )),
    );
  return out;
}
