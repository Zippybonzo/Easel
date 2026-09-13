import { nowIso } from "@/lib/time";
import { eq, inArray } from "drizzle-orm";
import { env } from "../cf";
import { db } from "../db/client";
import {
  type UserRole,
  discordRoleMappings,
  teamspaceDiscordRoles,
  teamspaceMembers,
  users,
} from "../db/schema";
import { bumpPermissionVersion } from "../permissions/resolve";
import { fetchGuildMemberAsBot } from "./discord";
import { invalidateSessionCache } from "./session";

const RANK: Record<UserRole, number> = { guest: 0, member: 1, admin: 2, owner: 3 };

export async function resolveWorkspaceRole(
  discordRoles: string[],
  fallback: UserRole = "member",
): Promise<UserRole> {
  if (!discordRoles.length) return fallback;
  const mappings = await db()
    .select()
    .from(discordRoleMappings)
    .where(inArray(discordRoleMappings.discordRoleId, discordRoles));
  if (!mappings.length) return fallback;
  let best: UserRole = "guest";
  for (const m of mappings) {
    const role = m.workspaceRole as UserRole;
    if (RANK[role] > RANK[best]) best = role;
  }
  return RANK[best] >= RANK[fallback] ? best : best;
}

export async function syncTeamspaceMembershipFromRoles(
  userId: string,
  discordRoles: string[],
): Promise<void> {
  if (!discordRoles.length) return;
  const grants = await db()
    .select()
    .from(teamspaceDiscordRoles)
    .where(inArray(teamspaceDiscordRoles.discordRoleId, discordRoles));
  if (!grants.length) return;
  const now = nowIso();
  const stmts = grants.map((g) =>
    db()
      .insert(teamspaceMembers)
      .values({
        teamspaceId: g.teamspaceId,
        userId,
        role: g.grantedRole,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing(),
  );
  if (stmts.length) await db().batch(stmts as [any, ...any[]]);
}

export async function syncUserFromDiscord(userId: string): Promise<"ok" | "left" | "skipped"> {
  const user = await db().query.users.findFirst({ where: eq(users.id, userId) });
  if (!user) return "skipped";
  const member = await fetchGuildMemberAsBot(env().WORKSPACE_DISCORD_GUILD_ID, user.discordId);
  if (!member) {
    if (!env().DISCORD_BOT_TOKEN) return "skipped";
    await db().update(users).set({ disabled: 1, updatedAt: nowIso() }).where(eq(users.id, userId));
    await invalidateSessionCache(userId);
    return "left";
  }
  const role =
    user.role === "owner" ? "owner" : await resolveWorkspaceRole(member.roles, user.role);
  await db()
    .update(users)
    .set({ discordRolesJson: member.roles, role, disabled: 0, updatedAt: nowIso() })
    .where(eq(users.id, userId));
  await syncTeamspaceMembershipFromRoles(userId, member.roles);
  await invalidateSessionCache(userId);
  await bumpPermissionVersion(userId);
  return "ok";
}

export async function resyncAllRoles(): Promise<{ synced: number; removed: number }> {
  const all = await db().select({ id: users.id }).from(users);
  let synced = 0;
  let removed = 0;
  for (const u of all) {
    const r = await syncUserFromDiscord(u.id);
    if (r === "ok") synced++;
    if (r === "left") removed++;
  }
  return { synced, removed };
}

export const roleRank = (r: UserRole) => RANK[r];
export const isAdmin = (r: UserRole) => RANK[r] >= RANK.admin;
