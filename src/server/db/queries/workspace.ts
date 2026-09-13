import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { all, db } from "../client";
import { type WorkspaceSettings, discordRoleMappings, users, workspace } from "../schema";

export const defaultSettings = (): WorkspaceSettings => ({
  versionRetention: { fullDays: 30, dailyDays: 90, weeklyDays: 365 },
  storageQuotaBytes: 200 * 1024 * 1024 * 1024,
  perFileLimitBytes: 5 * 1024 * 1024 * 1024,
  adminsSeePrivateTeamspaces: true,
  startWeekOn: 1,
  allowAnonymousForms: true,
});

export async function getWorkspace() {
  const ws = await db().query.workspace.findFirst();
  if (ws) return ws;
  const now = nowIso();
  const row = {
    id: newId(),
    name: "Easel",
    slug: "easel",
    iconFileId: null,
    settingsJson: defaultSettings(),
    createdAt: now,
    updatedAt: now,
  };
  await db().insert(workspace).values(row);
  return row;
}

export async function updateWorkspace(
  patch: Partial<{
    name: string;
    iconFileId: string | null;
    slug: string;
    settings: Partial<WorkspaceSettings>;
  }>,
) {
  const ws = await getWorkspace();
  const set: Record<string, unknown> = { updatedAt: nowIso() };
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.iconFileId !== undefined) set.iconFileId = patch.iconFileId;
  if (patch.slug !== undefined) set.slug = patch.slug;
  if (patch.settings) set.settingsJson = { ...ws.settingsJson, ...patch.settings };
  await db().update(workspace).set(set).where(eq(workspace.id, ws.id));
  return getWorkspace();
}

export async function listMembers() {
  return all<any>(
    `SELECT id, username, global_name, avatar_url, email, role, discord_roles_json, disabled, last_seen_at, created_at
     FROM users ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'member' THEN 2 ELSE 3 END, username`,
  );
}

export async function setMemberRole(
  userId: string,
  role: "owner" | "admin" | "member" | "guest",
): Promise<void> {
  await db().update(users).set({ role, updatedAt: nowIso() }).where(eq(users.id, userId));
}

export async function setMemberDisabled(userId: string, disabled: boolean): Promise<void> {
  await db()
    .update(users)
    .set({ disabled: disabled ? 1 : 0, updatedAt: nowIso() })
    .where(eq(users.id, userId));
}

export async function listRoleMappings() {
  return db().select().from(discordRoleMappings);
}

export async function setRoleMapping(
  discordRoleId: string,
  workspaceRole: string,
  label?: string,
): Promise<void> {
  const now = nowIso();
  await db()
    .insert(discordRoleMappings)
    .values({ discordRoleId, workspaceRole, label: label ?? null, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: discordRoleMappings.discordRoleId,
      set: { workspaceRole, label: label ?? null, updatedAt: now },
    });
}

export async function removeRoleMapping(discordRoleId: string): Promise<void> {
  await db()
    .delete(discordRoleMappings)
    .where(eq(discordRoleMappings.discordRoleId, discordRoleId));
}

export async function storageStats() {
  const total = await all<{ bytes: number; n: number }>(
    "SELECT COALESCE(SUM(size),0) AS bytes, COUNT(*) AS n FROM files WHERE status = 'ready'",
  );
  const byTeamspace = await all<any>(
    `SELECT COALESCE(f.teamspace_id, 'none') AS teamspace_id, SUM(f.size) AS bytes, COUNT(*) AS n
     FROM files f WHERE f.status = 'ready' GROUP BY f.teamspace_id`,
  );
  const largest = await all<any>(
    "SELECT id, name, mime, size, uploaded_by, created_at FROM files WHERE status = 'ready' ORDER BY size DESC LIMIT 25",
  );
  const orphaned = await all<any>(
    `SELECT f.id, f.name, f.size, f.created_at FROM files f
     LEFT JOIN file_refs r ON r.file_id = f.id WHERE r.file_id IS NULL ORDER BY f.created_at LIMIT 100`,
  );
  return {
    totalBytes: total[0]?.bytes ?? 0,
    fileCount: total[0]?.n ?? 0,
    byTeamspace,
    largest,
    orphaned,
  };
}
