import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import {
  type DiscordUserGuild,
  fetchGuildAsBot,
  fetchGuildMember,
  fetchGuildRoles,
  guildIconUrl,
  listGuildMembersAsBot,
} from "../auth/discord";
import { env } from "../cf";
import { all, db } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { workspace } from "../db/schema";
import {
  type MemberObservation,
  applyDiscordMemberships,
  canManageGuild,
  deriveRole,
  discordMemberIds,
  markLeftGuild,
  memberPermissionBits,
  usersByDiscordIds,
  workspaceMappings,
} from "./membership";
import { type WorkspaceRecord, invalidateWorkspace } from "./workspaces";

export type ManagedGuild = {
  id: string;
  name: string;
  icon: string | null;
  relation: "owner" | "manager";
};

export const managedGuildsKey = (userId: string) => `mg:${userId}`;

export function managedGuilds(guilds: DiscordUserGuild[]): ManagedGuild[] {
  return guilds
    .filter((g) => g.owner || canManageGuild(g.permissions))
    .map((g) => ({
      id: g.id,
      name: g.name,
      icon: guildIconUrl(g),
      relation: g.owner ? "owner" : "manager",
    }));
}

async function workspacesForGuilds(guildIds: string[]): Promise<WorkspaceRecord[]> {
  const out: WorkspaceRecord[] = [];
  for (const slice of chunked(guildIds))
    out.push(
      ...(await all<any>(
        `SELECT id FROM workspace WHERE status <> 'deleted' AND discord_guild_id IN (${placeholders(slice)})`,
        slice,
      )),
    );
  if (!out.length) return [];
  const rows = await Promise.all(
    out.map((r) => db().query.workspace.findFirst({ where: eq(workspace.id, r.id) })),
  );
  return rows.filter((r): r is WorkspaceRecord => !!r);
}

export async function syncMembershipsAtLogin(input: {
  userId: string;
  accessToken: string;
  guilds: DiscordUserGuild[];
}): Promise<void> {
  const byGuild = new Map(input.guilds.map((g) => [g.id, g]));
  const matched = await workspacesForGuilds([...byGuild.keys()]);
  await Promise.all(
    matched.map(async (ws) => {
      const guild = byGuild.get(ws.discordGuildId ?? "");
      if (!guild) return;
      const [mappings, member] = await Promise.all([
        workspaceMappings(ws.id),
        fetchGuildMember(input.accessToken, guild.id),
      ]);
      const roles = member?.roles ?? [];
      const observation: MemberObservation = {
        userId: input.userId,
        derived: deriveRole({
          isOwner: guild.owner,
          canManage: canManageGuild(guild.permissions),
          memberRoles: roles,
          mappings,
        }),
        discordRoles: roles,
        nick: member?.nick ?? null,
      };
      await applyDiscordMemberships(ws, [observation]);
    }),
  );

  const matchedIds = new Set(matched.map((w) => w.id));
  const stale = await all<{ workspace_id: string }>(
    `SELECT m.workspace_id FROM workspace_members m JOIN workspace w ON w.id = m.workspace_id
     WHERE m.user_id = ? AND m.source = 'discord' AND m.status = 'active' AND w.discord_guild_id IS NOT NULL`,
    [input.userId],
  );
  for (const row of stale) {
    if (matchedIds.has(row.workspace_id)) continue;
    const ws = await db().query.workspace.findFirst({ where: eq(workspace.id, row.workspace_id) });
    if (ws) await markLeftGuild(ws, [input.userId]);
  }
}

export async function syncWorkspaceMembers(
  ws: WorkspaceRecord,
): Promise<{ synced: number; left: number; added: number } | null> {
  const guildId = ws.discordGuildId;
  if (!guildId || !env().DISCORD_BOT_TOKEN || ws.status !== "active") return null;
  const guild = await fetchGuildAsBot(guildId);
  if (!guild) {
    await db().update(workspace).set({ lastSyncAt: nowIso() }).where(eq(workspace.id, ws.id));
    return null;
  }
  const [guildRoles, mappings] = await Promise.all([
    fetchGuildRoles(guildId),
    workspaceMappings(ws.id),
  ]);

  const members = new Map<string, { roles: string[]; nick: string | null }>();
  let after = "0";
  for (let page = 0; page < 50; page++) {
    const batch = await listGuildMembersAsBot(guildId, after, 1000);
    if (!batch) return null;
    for (const m of batch)
      if (m.user?.id) members.set(m.user.id, { roles: m.roles ?? [], nick: m.nick ?? null });
    if (batch.length < 1000) break;
    after = batch[batch.length - 1]?.user?.id ?? after;
  }

  const known = await discordMemberIds(ws.id);
  const knownByDiscord = new Map(known.map((k) => [k.discordId, k]));
  const easelUsers = await usersByDiscordIds([...members.keys()]);

  const observations: MemberObservation[] = [];
  let added = 0;
  for (const [discordId, member] of members) {
    const user = easelUsers.get(discordId);
    if (!user || user.bannedAt) continue;
    if (!knownByDiscord.has(discordId)) added++;
    observations.push({
      userId: user.id,
      derived: deriveRole({
        isOwner: guild.owner_id === discordId,
        canManage: canManageGuild(memberPermissionBits(guildId, member.roles, guildRoles)),
        memberRoles: member.roles,
        mappings,
      }),
      discordRoles: member.roles,
      nick: member.nick,
    });
  }
  await applyDiscordMemberships(ws, observations);

  const departed = known
    .filter((k) => k.status === "active" && !members.has(k.discordId))
    .map((k) => k.userId);
  await markLeftGuild(ws, departed);

  await db()
    .update(workspace)
    .set({
      discordGuildName: guild.name,
      discordGuildIcon: guildIconUrl(guild),
      lastSyncAt: nowIso(),
    })
    .where(eq(workspace.id, ws.id));
  invalidateWorkspace(ws.id);
  return { synced: observations.length, left: departed.length, added };
}
