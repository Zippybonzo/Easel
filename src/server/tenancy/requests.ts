import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, desc, eq } from "drizzle-orm";
import { env } from "../cf";
import { all, db, first } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { workspaceRequests } from "../db/schema";
import { botInGuild } from "./bot";
import { tenancyEnabled } from "./flags";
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
  if (!(await slugAvailable(slug))) throw conflict("That address is taken");
  const pending = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM workspace_requests WHERE requested_by = ? AND status = 'pending'",
    [userId],
  );
  if ((pending?.n ?? 0) >= MAX_PENDING_PER_USER)
    throw badRequest("You already have three pending requests");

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
  return (await db().query.workspaceRequests.findFirst({
    where: eq(workspaceRequests.id, id),
  })) as WorkspaceRequestRecord;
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

export async function withdrawRequest(userId: string, id: string): Promise<void> {
  const row = await db().query.workspaceRequests.findFirst({
    where: and(eq(workspaceRequests.id, id), eq(workspaceRequests.requestedBy, userId)),
  });
  if (!row) throw notFound("Request not found");
  if (row.status !== "pending") throw conflict("Only pending requests can be withdrawn");
  await db()
    .update(workspaceRequests)
    .set({ status: "withdrawn", updatedAt: nowIso() })
    .where(and(eq(workspaceRequests.id, id), eq(workspaceRequests.status, "pending")));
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
