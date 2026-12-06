import { hasDiscordAccount } from "../auth/discord";
import { env } from "../cf";
import { all, first } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { botInGuild, botInviteUrl } from "./bot";
import { readManagedGuilds, workspacesForGuildIds } from "./requests";
import { listUserWorkspaces } from "./workspaces";

/** A Discord server the person owns or manages, and what they can do with it in Easel. */
export type RequestableGuild = {
  id: string;
  name: string;
  icon: string | null;
  state: "has_workspace" | "needs_bot" | "ready" | "pending";
  workspaceSlug: string | null;
  isMember: boolean;
  botUrl: string;
};

/**
 * The servers for the "For a Discord server" request, or null when Easel can't read them
 * (signed in without Discord, or the list expired and they need to sign in again).
 */
export async function requestableGuilds(user: {
  id: string;
  discordId: string;
}): Promise<RequestableGuild[] | null> {
  if (!hasDiscordAccount(user.discordId)) return null;
  const managed = await readManagedGuilds(user.id);
  if (!managed) return null;
  const ids = managed.map((g) => g.id);
  const [existing, memberships, pending] = await Promise.all([
    workspacesForGuildIds(ids),
    listUserWorkspaces(user.id),
    pendingGuilds(ids),
  ]);
  const pendingGuildIds = new Set(pending);
  const byGuild = new Map(existing.map((w) => [w.discord_guild_id, w]));
  const clientId = env().DISCORD_CLIENT_ID;
  return Promise.all(
    managed.map(async (g) => {
      const ws = byGuild.get(g.id);
      const isMember = ws
        ? memberships.some((m) => m.workspace.id === ws.id && m.membership.status === "active")
        : false;
      const present = ws ? true : await botInGuild(g.id);
      return {
        id: g.id,
        name: g.name,
        icon: g.icon,
        state: ws
          ? "has_workspace"
          : pendingGuildIds.has(g.id)
            ? "pending"
            : present
              ? "ready"
              : "needs_bot",
        workspaceSlug: ws?.slug ?? null,
        isMember,
        botUrl: botInviteUrl(clientId, g.id),
      } satisfies RequestableGuild;
    }),
  );
}

async function pendingGuilds(ids: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const slice of chunked(ids))
    for (const row of await all<{ id: string }>(
      `SELECT discord_guild_id AS id FROM workspace_requests
       WHERE status = 'pending' AND discord_guild_id IN (${placeholders(slice)})`,
      slice,
    ))
      out.push(row.id);
  return out;
}

/**
 * Whether someone who can't open a workspace is one of its people (it is suspended, or their
 * access is paused), so they can be told why on /welcome instead of seeing "not found".
 * Never true for outsiders, so it reveals nothing about workspaces they have no part in.
 */
export async function memberOfUnavailable(slug: string, userId: string): Promise<boolean> {
  const row = await first<{ x: number }>(
    `SELECT 1 AS x FROM workspace w JOIN workspace_members m ON m.workspace_id = w.id
     WHERE w.slug = ? AND m.user_id = ? AND m.status <> 'removed'`,
    [slug, userId],
  );
  return !!row;
}
