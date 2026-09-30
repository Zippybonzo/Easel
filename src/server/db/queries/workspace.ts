import { nowIso } from "@/lib/time";
import { and, eq } from "drizzle-orm";
import {
  type MembershipRecord,
  getWorkspaceById,
  invalidateMembership,
  invalidateWorkspace,
} from "../../tenancy/workspaces";
import { all, db } from "../client";
import {
  type MembershipStatusReason,
  type WorkspaceRole,
  type WorkspaceSettings,
  users,
  workspace,
  workspaceMembers,
  workspaceRoleMappings,
} from "../schema";

export { defaultSettings } from "../../tenancy/workspaces";

export async function updateWorkspace(
  workspaceId: string,
  patch: Partial<{
    name: string;
    iconFileId: string | null;
    slug: string;
    settings: Partial<WorkspaceSettings>;
  }>,
) {
  const ws = await getWorkspaceById(workspaceId);
  if (!ws) return null;
  const set: Record<string, unknown> = { updatedAt: nowIso() };
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.iconFileId !== undefined) set.iconFileId = patch.iconFileId;
  if (patch.slug !== undefined) set.slug = patch.slug.toLowerCase();
  if (patch.settings) set.settingsJson = { ...ws.settingsJson, ...patch.settings };
  await db().update(workspace).set(set).where(eq(workspace.id, ws.id));
  invalidateWorkspace(ws.id);
  return getWorkspaceById(ws.id);
}

export type MemberRow = {
  id: string;
  username: string;
  global_name: string | null;
  avatar_url: string | null;
  email: string | null;
  role: WorkspaceRole;
  role_source: string;
  status: MembershipRecord["status"];
  status_reason: string | null;
  source: "discord" | "invite";
  discord_roles_json: string | null;
  discord_nick: string | null;
  last_seen_at: string | null;
  last_active_at: string | null;
  joined_at: string;
  disabled: number;
};

export async function listMembers(
  workspaceId: string,
  options: { includeInactive?: boolean } = {},
): Promise<MemberRow[]> {
  return all<MemberRow>(
    `SELECT u.id, u.username, u.global_name, u.avatar_url, u.email, m.role, m.role_source, m.status,
       m.status_reason, m.source, m.discord_roles_json, m.discord_nick, u.last_seen_at, m.last_active_at,
       m.joined_at, CASE WHEN m.status = 'active' THEN 0 ELSE 1 END AS disabled
     FROM workspace_members m JOIN users u ON u.id = m.user_id
     WHERE m.workspace_id = ?${options.includeInactive ? "" : " AND m.status = 'active'"}
     ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'member' THEN 2 ELSE 3 END, u.username`,
    [workspaceId],
  );
}

export async function mirrorLegacy(workspaceId: string, userId: string): Promise<void> {
  const ws = await getWorkspaceById(workspaceId);
  if (!ws?.isDefault) return;
  const m = await db().query.workspaceMembers.findFirst({
    where: and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)),
  });
  if (!m) return;
  await db()
    .update(users)
    .set({
      role: m.status === "active" ? m.role : "member",
      disabled: m.status === "active" ? 0 : 1,
      updatedAt: nowIso(),
    })
    .where(eq(users.id, userId));
}

export async function setMemberRole(
  workspaceId: string,
  userId: string,
  role: WorkspaceRole,
  actorId: string,
): Promise<void> {
  const now = nowIso();
  await db()
    .update(workspaceMembers)
    .set({ role, roleSource: "manual", statusChangedBy: actorId, updatedAt: now })
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)));
  invalidateMembership(workspaceId, userId);
  await mirrorLegacy(workspaceId, userId);
}

export async function setMemberStatus(
  workspaceId: string,
  userId: string,
  active: boolean,
  actorId: string,
  reason: MembershipStatusReason = "removed_by_admin",
): Promise<void> {
  const now = nowIso();
  await db()
    .update(workspaceMembers)
    .set({
      status: active ? "active" : "removed",
      statusReason: active ? null : reason,
      statusChangedAt: now,
      statusChangedBy: actorId,
      updatedAt: now,
    })
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)));
  invalidateMembership(workspaceId, userId);
  await mirrorLegacy(workspaceId, userId);
}

export async function listRoleMappings(workspaceId: string) {
  return db()
    .select()
    .from(workspaceRoleMappings)
    .where(eq(workspaceRoleMappings.workspaceId, workspaceId));
}

export async function setRoleMapping(
  workspaceId: string,
  discordRoleId: string,
  workspaceRole: Exclude<WorkspaceRole, "owner">,
  label: string | undefined,
  actorId: string,
): Promise<void> {
  const now = nowIso();
  await db()
    .insert(workspaceRoleMappings)
    .values({
      workspaceId,
      discordRoleId,
      workspaceRole,
      label: label ?? null,
      createdBy: actorId,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [workspaceRoleMappings.workspaceId, workspaceRoleMappings.discordRoleId],
      set: { workspaceRole, label: label ?? null, updatedAt: now },
    });
}

export async function removeRoleMapping(workspaceId: string, discordRoleId: string): Promise<void> {
  await db()
    .delete(workspaceRoleMappings)
    .where(
      and(
        eq(workspaceRoleMappings.workspaceId, workspaceId),
        eq(workspaceRoleMappings.discordRoleId, discordRoleId),
      ),
    );
}

export async function storageStats(workspaceId: string) {
  const total = await all<{ bytes: number; n: number }>(
    "SELECT COALESCE(SUM(size),0) AS bytes, COUNT(*) AS n FROM files WHERE workspace_id = ? AND kind = 'upload' AND status = 'ready'",
    [workspaceId],
  );
  const byTeamspace = await all<any>(
    `SELECT COALESCE(f.teamspace_id, 'none') AS teamspace_id, SUM(f.size) AS bytes, COUNT(*) AS n
     FROM files f WHERE f.workspace_id = ? AND f.kind = 'upload' AND f.status = 'ready' GROUP BY f.teamspace_id`,
    [workspaceId],
  );
  const largest = await all<any>(
    "SELECT id, name, mime, size, uploaded_by, created_at FROM files WHERE workspace_id = ? AND kind = 'upload' AND status = 'ready' ORDER BY size DESC LIMIT 25",
    [workspaceId],
  );
  const orphaned = await all<any>(
    `SELECT f.id, f.name, f.size, f.created_at FROM files f
     LEFT JOIN file_refs r ON r.file_id = f.id
     WHERE f.workspace_id = ? AND f.kind = 'upload' AND r.file_id IS NULL ORDER BY f.created_at LIMIT 100`,
    [workspaceId],
  );
  return {
    totalBytes: total[0]?.bytes ?? 0,
    fileCount: total[0]?.n ?? 0,
    byTeamspace,
    largest,
    orphaned,
  };
}
