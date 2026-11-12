import { nowIso } from "@/lib/time";
import { and, eq, inArray } from "drizzle-orm";
import { invalidateSessionCache } from "../auth/session";
import { all, db } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import {
  type MembershipStatusReason,
  type RoleSource,
  type WorkspaceRole,
  teamspaceDiscordRoles,
  teamspaceMembers,
  teamspaces,
  users,
  workspaceMembers,
  workspaceRoleMappings,
} from "../db/schema";
import { joinDefaultTeamspaces } from "./default-teamspaces";
import {
  type MembershipRecord,
  type WorkspaceRecord,
  getQuotas,
  invalidateMembership,
} from "./workspaces";

const ADMINISTRATOR = 1n << 3n;
const MANAGE_GUILD = 1n << 5n;

export function canManageGuild(permissions: string | bigint | null | undefined): boolean {
  if (permissions === null || permissions === undefined || permissions === "") return false;
  const bits = typeof permissions === "bigint" ? permissions : BigInt(permissions);
  return (bits & (ADMINISTRATOR | MANAGE_GUILD)) !== 0n;
}

export function memberPermissionBits(
  guildId: string,
  memberRoleIds: string[],
  guildRoles: { id: string; permissions: string }[],
): bigint {
  const held = new Set(memberRoleIds);
  let bits = 0n;
  for (const role of guildRoles)
    if (role.id === guildId || held.has(role.id)) bits |= BigInt(role.permissions);
  return bits;
}

export type RoleMapping = { discordRoleId: string; workspaceRole: Exclude<WorkspaceRole, "owner"> };

export type DerivedRole =
  | { role: WorkspaceRole; source: RoleSource; denied?: undefined }
  | { denied: "no_mapped_role"; role?: undefined; source?: undefined };

const RANK: Record<WorkspaceRole, number> = { guest: 0, member: 1, admin: 2, owner: 3 };

export const roleAtLeast = (role: WorkspaceRole, min: WorkspaceRole) => RANK[role] >= RANK[min];

export function deriveRole(input: {
  isOwner: boolean;
  canManage: boolean;
  memberRoles: string[];
  mappings: RoleMapping[];
}): DerivedRole {
  if (input.isOwner) return { role: "owner", source: "guild_owner" };
  const held = new Set(input.memberRoles);
  let mapped: WorkspaceRole | null = null;
  for (const m of input.mappings)
    if (held.has(m.discordRoleId) && (!mapped || RANK[m.workspaceRole] > RANK[mapped]))
      mapped = m.workspaceRole;
  if (input.canManage)
    return { role: "admin", source: mapped === "admin" ? "mapping" : "guild_permission" };
  if (mapped) return { role: mapped, source: "mapping" };
  if (input.mappings.length) return { denied: "no_mapped_role" };
  return { role: "member", source: "default" };
}

export async function workspaceMappings(workspaceId: string): Promise<RoleMapping[]> {
  return db()
    .select({
      discordRoleId: workspaceRoleMappings.discordRoleId,
      workspaceRole: workspaceRoleMappings.workspaceRole,
    })
    .from(workspaceRoleMappings)
    .where(eq(workspaceRoleMappings.workspaceId, workspaceId));
}

const STICKY: MembershipStatusReason[] = [
  "removed_by_admin",
  "suspended_by_operator",
  "left_workspace",
];

export type MemberObservation = {
  userId: string;
  derived: DerivedRole;
  discordRoles: string[];
  nick: string | null;
};

type PlannedWrite = {
  userId: string;
  values: Partial<MembershipRecord>;
  insert: boolean;
  activeRole: WorkspaceRole | null;
  discordRoles: string[];
};

async function activeCount(workspaceId: string, role: "guest" | "member"): Promise<number> {
  const rows = await all<{ n: number }>(
    role === "guest"
      ? "SELECT COUNT(*) AS n FROM workspace_members WHERE workspace_id = ? AND status = 'active' AND role = 'guest'"
      : "SELECT COUNT(*) AS n FROM workspace_members WHERE workspace_id = ? AND status = 'active' AND role <> 'guest'",
    [workspaceId],
  );
  return rows[0]?.n ?? 0;
}

export async function applyDiscordMemberships(
  ws: WorkspaceRecord,
  observations: MemberObservation[],
): Promise<Map<string, MembershipRecord["status"]>> {
  const result = new Map<string, MembershipRecord["status"]>();
  if (!observations.length) return result;
  const existing = new Map<string, MembershipRecord>();
  for (const slice of chunked(observations.map((o) => o.userId)))
    for (const row of await db()
      .select()
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, ws.id), inArray(workspaceMembers.userId, slice))))
      existing.set(row.userId, row);

  const quotas = await getQuotas(ws.id);
  let seats = quotas.maxMembers - (await activeCount(ws.id, "member"));
  const now = nowIso();
  const writes: PlannedWrite[] = [];

  for (const obs of observations) {
    const prev = existing.get(obs.userId);
    const base = {
      discordRolesJson: obs.discordRoles,
      discordNick: obs.nick,
      syncedAt: now,
      updatedAt: now,
    };
    if (prev?.source === "link" || (prev?.statusReason && STICKY.includes(prev.statusReason))) {
      writes.push({
        userId: obs.userId,
        values: base,
        insert: false,
        activeRole: null,
        discordRoles: obs.discordRoles,
      });
      result.set(obs.userId, prev.status);
      continue;
    }
    let status: MembershipRecord["status"] = "active";
    let statusReason: MembershipStatusReason | null = null;
    let role: WorkspaceRole = prev?.role ?? "member";
    let roleSource: RoleSource = prev?.roleSource ?? "default";
    if (obs.derived.denied) {
      status = "suspended";
      statusReason = "no_mapped_role";
    } else if (
      prev &&
      prev.status === "active" &&
      (prev.roleSource === "manual" || (prev.role === "owner" && prev.roleSource === "legacy")) &&
      obs.derived.role !== "owner"
    ) {
      role = prev.role;
      roleSource = prev.roleSource;
    } else {
      role = obs.derived.role;
      roleSource = obs.derived.source;
      const wasActiveSeat = prev?.status === "active" && prev.role !== "guest";
      if (role !== "guest" && !wasActiveSeat && role !== "owner") {
        if (seats <= 0) {
          status = "suspended";
          statusReason = "member_quota";
        } else seats--;
      }
    }
    const changed =
      !prev ||
      prev.status !== status ||
      prev.statusReason !== statusReason ||
      prev.role !== role ||
      prev.source !== "discord";
    const values: Partial<MembershipRecord> = {
      ...base,
      role,
      roleSource,
      status,
      statusReason,
      source: "discord",
      ...(changed ? { statusChangedAt: now, statusChangedBy: null } : {}),
    };
    writes.push({
      userId: obs.userId,
      values,
      insert: !prev,
      activeRole: status === "active" ? role : null,
      discordRoles: obs.discordRoles,
    });
    result.set(obs.userId, status);
  }

  const stmts: any[] = [];
  for (const w of writes) {
    if (w.insert)
      stmts.push(
        db()
          .insert(workspaceMembers)
          .values({
            workspaceId: ws.id,
            userId: w.userId,
            role: w.values.role ?? "member",
            roleSource: w.values.roleSource ?? "default",
            status: w.values.status ?? "active",
            statusReason: w.values.statusReason ?? null,
            source: "discord",
            discordRolesJson: w.discordRoles,
            discordNick: w.values.discordNick ?? null,
            joinedAt: now,
            syncedAt: now,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing(),
      );
    else
      stmts.push(
        db()
          .update(workspaceMembers)
          .set(w.values)
          .where(
            and(eq(workspaceMembers.workspaceId, ws.id), eq(workspaceMembers.userId, w.userId)),
          ),
      );
    if (ws.isDefault && w.values.status)
      stmts.push(
        db()
          .update(users)
          .set({
            role: w.values.status === "active" ? (w.values.role ?? "member") : "member",
            disabled: w.values.status === "active" ? 0 : 1,
            discordRolesJson: w.discordRoles,
            updatedAt: now,
          })
          .where(eq(users.id, w.userId)),
      );
  }
  for (let i = 0; i < stmts.length; i += 50)
    await db().batch(stmts.slice(i, i + 50) as [any, ...any[]]);

  await grantTeamspacesFromRoles(
    ws.id,
    writes.filter((w) => w.activeRole && w.activeRole !== "guest"),
  );
  await joinDefaultTeamspaces(
    ws,
    writes.filter((w) => w.insert && w.activeRole && w.activeRole !== "guest").map((w) => w.userId),
  );
  for (const w of writes) invalidateMembership(ws.id, w.userId);
  return result;
}

async function grantTeamspacesFromRoles(
  workspaceId: string,
  writes: PlannedWrite[],
): Promise<void> {
  if (!writes.length) return;
  const grants = await db()
    .select({
      teamspaceId: teamspaceDiscordRoles.teamspaceId,
      discordRoleId: teamspaceDiscordRoles.discordRoleId,
      grantedRole: teamspaceDiscordRoles.grantedRole,
    })
    .from(teamspaceDiscordRoles)
    .innerJoin(teamspaces, eq(teamspaces.id, teamspaceDiscordRoles.teamspaceId))
    .where(eq(teamspaces.workspaceId, workspaceId));
  if (!grants.length) return;
  const now = nowIso();
  const stmts: any[] = [];
  for (const w of writes) {
    const held = new Set(w.discordRoles);
    for (const g of grants)
      if (held.has(g.discordRoleId))
        stmts.push(
          db()
            .insert(teamspaceMembers)
            .values({
              teamspaceId: g.teamspaceId,
              userId: w.userId,
              role: g.grantedRole,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoNothing(),
        );
  }
  for (let i = 0; i < stmts.length; i += 50)
    await db().batch(stmts.slice(i, i + 50) as [any, ...any[]]);
}

export async function markLeftGuild(ws: WorkspaceRecord, userIds: string[]): Promise<void> {
  if (!userIds.length) return;
  const now = nowIso();
  for (const slice of chunked(userIds)) {
    await db()
      .update(workspaceMembers)
      .set({
        status: "suspended",
        statusReason: "left_guild",
        statusChangedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(workspaceMembers.workspaceId, ws.id),
          eq(workspaceMembers.source, "discord"),
          eq(workspaceMembers.status, "active"),
          inArray(workspaceMembers.userId, slice),
        ),
      );
    if (ws.isDefault)
      await db().update(users).set({ disabled: 1, updatedAt: now }).where(inArray(users.id, slice));
  }
  for (const id of userIds) {
    invalidateMembership(ws.id, id);
    await invalidateSessionCache(id);
  }
}

export async function discordMemberIds(
  workspaceId: string,
): Promise<{ userId: string; discordId: string; status: MembershipRecord["status"] }[]> {
  return all(
    `SELECT m.user_id AS userId, u.discord_id AS discordId, m.status
     FROM workspace_members m JOIN users u ON u.id = m.user_id
     WHERE m.workspace_id = ? AND m.source = 'discord'`,
    [workspaceId],
  );
}

export async function usersByDiscordIds(
  discordIds: string[],
): Promise<Map<string, { id: string; bannedAt: string | null }>> {
  const out = new Map<string, { id: string; bannedAt: string | null }>();
  for (const slice of chunked(discordIds))
    for (const row of await all<{ id: string; discord_id: string; banned_at: string | null }>(
      `SELECT id, discord_id, banned_at FROM users WHERE discord_id IN (${placeholders(slice)})`,
      slice,
    ))
      out.set(row.discord_id, { id: row.id, bannedAt: row.banned_at });
  return out;
}
