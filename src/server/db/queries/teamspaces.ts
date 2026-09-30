import { badRequest, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, asc, eq, inArray } from "drizzle-orm";
import { bumpPermissionVersion } from "../../permissions/resolve";
import { all, db, first } from "../client";
import {
  type TeamspaceAccess,
  type TeamspaceRole,
  teamspaceDiscordRoles,
  teamspaceMembers,
  teamspaces,
} from "../schema";
import { recordActivity } from "./activity";

export async function listTeamspaces(workspaceId: string, ids?: string[]) {
  const allowed = ids ? new Set(ids) : null;
  const rows = await db().select().from(teamspaces).where(eq(teamspaces.workspaceId, workspaceId));
  return rows
    .filter((t) => !t.archived && (!allowed || allowed.has(t.id)))
    .sort((a, b) => a.sortIndex - b.sortIndex)
    .map((t) => ({ ...t, archived: !!t.archived }));
}

export async function createTeamspace(input: {
  name: string;
  icon?: string;
  description?: string;
  access?: TeamspaceAccess;
  defaultRole?: Exclude<TeamspaceRole, "owner">;
  actorId: string;
  workspaceId: string;
}) {
  const id = newId();
  const now = nowIso();
  const top = await first<{ mx: number | null }>(
    "SELECT MAX(sort_index) AS mx FROM teamspaces WHERE workspace_id = ?",
    [input.workspaceId],
  );
  await db().batch([
    db()
      .insert(teamspaces)
      .values({
        id,
        name: input.name,
        icon: input.icon ?? null,
        description: input.description ?? null,
        access: input.access ?? "open",
        defaultRole: input.defaultRole ?? "editor",
        archived: 0,
        workspaceId: input.workspaceId,
        sortIndex: (top?.mx ?? 0) + 1024,
        createdAt: now,
        updatedAt: now,
      }),
    db().insert(teamspaceMembers).values({
      teamspaceId: id,
      userId: input.actorId,
      role: "owner",
      createdAt: now,
      updatedAt: now,
    }),
  ] as [any, ...any[]]);
  await recordActivity({
    actorId: input.actorId,
    workspaceId: input.workspaceId,
    teamspaceId: id,
    kind: "teamspace.created",
    payload: { name: input.name },
  });
  await bumpPermissionVersion();
  return (await db().query.teamspaces.findFirst({ where: eq(teamspaces.id, id) }))!;
}

export async function updateTeamspace(
  teamspaceId: string,
  patch: Partial<{
    name: string;
    icon: string | null;
    description: string | null;
    access: TeamspaceAccess;
    defaultRole: Exclude<TeamspaceRole, "owner">;
    archived: boolean;
    sortIndex: number;
  }>,
) {
  const set: Record<string, unknown> = { updatedAt: nowIso() };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (k === "archived") set.archived = v ? 1 : 0;
    else set[k] = v;
  }
  await db().update(teamspaces).set(set).where(eq(teamspaces.id, teamspaceId));
  await bumpPermissionVersion();
  return (await db().query.teamspaces.findFirst({ where: eq(teamspaces.id, teamspaceId) }))!;
}

export async function deleteTeamspace(teamspaceId: string): Promise<void> {
  await db().batch([
    db().delete(teamspaceMembers).where(eq(teamspaceMembers.teamspaceId, teamspaceId)),
    db().delete(teamspaceDiscordRoles).where(eq(teamspaceDiscordRoles.teamspaceId, teamspaceId)),
    db().delete(teamspaces).where(eq(teamspaces.id, teamspaceId)),
  ] as [any, ...any[]]);
  await bumpPermissionVersion();
}

export async function teamspaceMemberList(teamspaceId: string) {
  return all<any>(
    `SELECT m.*, u.username, u.global_name, u.avatar_url, wm.role AS workspace_role
     FROM teamspace_members m
     JOIN teamspaces t ON t.id = m.teamspace_id
     JOIN workspace_members wm ON wm.workspace_id = t.workspace_id AND wm.user_id = m.user_id
     JOIN users u ON u.id = m.user_id
     WHERE m.teamspace_id = ? ORDER BY u.username`,
    [teamspaceId],
  );
}

export async function setTeamspaceMember(
  teamspaceId: string,
  userId: string,
  role: TeamspaceRole,
  actorId: string,
): Promise<void> {
  const target = await first<{ role: string | null }>(
    `SELECT m.role FROM teamspaces t
     LEFT JOIN workspace_members m ON m.workspace_id = t.workspace_id AND m.user_id = ? AND m.status = 'active'
     WHERE t.id = ?`,
    [userId, teamspaceId],
  );
  if (!target) throw notFound("Teamspace not found");
  if (!target.role) throw notFound("Member not found");
  if (target.role === "guest") throw badRequest("Guests cannot be added to a teamspace");
  const now = nowIso();
  await db()
    .insert(teamspaceMembers)
    .values({ teamspaceId, userId, role, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: [teamspaceMembers.teamspaceId, teamspaceMembers.userId],
      set: { role, updatedAt: now },
    });
  await recordActivity({
    actorId,
    teamspaceId,
    kind: "teamspace.member_added",
    payload: { userId, role },
  });
  await bumpPermissionVersion(userId);
}

export async function removeTeamspaceMember(teamspaceId: string, userId: string): Promise<void> {
  await db()
    .delete(teamspaceMembers)
    .where(and(eq(teamspaceMembers.teamspaceId, teamspaceId), eq(teamspaceMembers.userId, userId)));
  await bumpPermissionVersion(userId);
}

export async function setTeamspaceDiscordRole(
  teamspaceId: string,
  discordRoleId: string,
  grantedRole: TeamspaceRole,
): Promise<void> {
  const now = nowIso();
  await db()
    .insert(teamspaceDiscordRoles)
    .values({ teamspaceId, discordRoleId, grantedRole, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: [teamspaceDiscordRoles.teamspaceId, teamspaceDiscordRoles.discordRoleId],
      set: { grantedRole, updatedAt: now },
    });
}

export async function removeTeamspaceDiscordRole(
  teamspaceId: string,
  discordRoleId: string,
): Promise<void> {
  await db()
    .delete(teamspaceDiscordRoles)
    .where(
      and(
        eq(teamspaceDiscordRoles.teamspaceId, teamspaceId),
        eq(teamspaceDiscordRoles.discordRoleId, discordRoleId),
      ),
    );
}

export async function teamspaceDiscordRoleList(teamspaceId: string) {
  return db()
    .select()
    .from(teamspaceDiscordRoles)
    .where(eq(teamspaceDiscordRoles.teamspaceId, teamspaceId));
}

export { teamspaces, asc };
