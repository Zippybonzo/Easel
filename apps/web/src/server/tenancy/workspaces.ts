import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, eq } from "drizzle-orm";
import { localCached, localDelete, localDeletePrefix } from "../cache/local";
import { env } from "../cf";
import { all, db, first } from "../db/client";
import { type WorkspaceSettings, workspace, workspaceMembers, workspaceQuotas } from "../db/schema";
import { getWorkspacePlan } from "../plans";
import { tenancyEnabled } from "./flags";

export type WorkspaceRecord = typeof workspace.$inferSelect;
export type MembershipRecord = typeof workspaceMembers.$inferSelect;
export type QuotaRecord = typeof workspaceQuotas.$inferSelect;

const WORKSPACE_TTL_MS = 30_000;
const MEMBERSHIP_TTL_MS = 10_000;

export const defaultSettings = (): WorkspaceSettings => ({
  versionRetention: { fullDays: 30, dailyDays: 90, weeklyDays: 365 },
  storageQuotaBytes: 10 * 1024 ** 3,
  perFileLimitBytes: 100 * 1024 ** 2,
  adminsSeePrivateTeamspaces: true,
  startWeekOn: 1,
  allowAnonymousForms: true,
  pageAnalyticsEnabled: true,
});

export const defaultQuotas = (): Omit<
  QuotaRecord,
  "workspaceId" | "updatedBy" | "createdAt" | "updatedAt" | "custom"
> => ({
  storageBytes: 10 * 1024 ** 3,
  perFileBytes: 100 * 1024 ** 2,
  maxPages: 100_000,
  maxMembers: 250,
  maxGuests: 50,
  guestInvitesPerDay: 50,
  exportsPerDay: 5,
  apiTokensPerUser: 10,
});

export const isUsable = (ws: Pick<WorkspaceRecord, "status"> | null | undefined): boolean =>
  ws?.status === "active";

export function getWorkspaceById(id: string): Promise<WorkspaceRecord | null> {
  return localCached(`ws:id:${id}`, WORKSPACE_TTL_MS, async () => {
    return (await db().query.workspace.findFirst({ where: eq(workspace.id, id) })) ?? null;
  });
}

export function getWorkspaceBySlug(slug: string): Promise<WorkspaceRecord | null> {
  return localCached(`ws:slug:${slug.toLowerCase()}`, WORKSPACE_TTL_MS, async () => {
    return (
      (await db().query.workspace.findFirst({ where: eq(workspace.slug, slug.toLowerCase()) })) ??
      null
    );
  });
}

export function getWorkspaceByGuild(guildId: string): Promise<WorkspaceRecord | null> {
  return localCached(`ws:guild:${guildId}`, WORKSPACE_TTL_MS, async () => {
    return (
      (await db().query.workspace.findFirst({ where: eq(workspace.discordGuildId, guildId) })) ??
      null
    );
  });
}

export function invalidateWorkspace(id?: string): void {
  if (id) localDelete(`ws:id:${id}`);
  localDeletePrefix(id ? "ws:slug:" : "ws:");
  localDeletePrefix("ws:guild:");
  localDelete("ws:default");
  localDeletePrefix("quota:");
}

export function getQuotas(workspaceId: string): Promise<QuotaRecord> {
  return localCached(`quota:${workspaceId}`, WORKSPACE_TTL_MS, async () => {
    const row = await db().query.workspaceQuotas.findFirst({
      where: eq(workspaceQuotas.workspaceId, workspaceId),
    });
    // Limits an operator set by hand win; otherwise the workspace's plan sets them.
    if (row?.custom) return row;
    const now = nowIso();
    // Without multi-tenancy there is one workspace and nothing to sell: plans don't apply.
    const limits = tenancyEnabled()
      ? (await getWorkspacePlan(workspaceId)).quotas
      : defaultQuotas();
    return {
      workspaceId,
      ...limits,
      custom: 0,
      updatedBy: row?.updatedBy ?? null,
      createdAt: row?.createdAt ?? now,
      updatedAt: row?.updatedAt ?? now,
    };
  });
}

export function getMembership(
  workspaceId: string,
  userId: string,
): Promise<MembershipRecord | null> {
  return localCached(`mem:${workspaceId}:${userId}`, MEMBERSHIP_TTL_MS, async () => {
    return (
      (await db().query.workspaceMembers.findFirst({
        where: and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
        ),
      })) ?? null
    );
  });
}

export type UserWorkspace = {
  workspace: WorkspaceRecord;
  membership: MembershipRecord;
};

export function listUserWorkspaces(userId: string): Promise<UserWorkspace[]> {
  return localCached(`mems:${userId}`, MEMBERSHIP_TTL_MS, async () => {
    const rows = await db()
      .select({ workspace, membership: workspaceMembers })
      .from(workspaceMembers)
      .innerJoin(workspace, eq(workspace.id, workspaceMembers.workspaceId))
      .where(eq(workspaceMembers.userId, userId));
    return rows
      .filter((r) => r.workspace.status !== "deleted")
      .sort((a, b) => a.workspace.name.localeCompare(b.workspace.name));
  });
}

export function invalidateUserWorkspaces(userId: string): void {
  localDelete(`mems:${userId}`);
}

export function invalidateMembership(workspaceId: string, userId: string): void {
  localDelete(`mem:${workspaceId}:${userId}`);
  localDelete(`mems:${userId}`);
  localDeletePrefix(`perm:${userId}:`);
}

export async function activeMemberIds(
  workspaceId: string,
  userIds: string[],
): Promise<Set<string>> {
  const out = new Set<string>();
  if (!userIds.length) return out;
  for (let i = 0; i < userIds.length; i += 90) {
    const slice = userIds.slice(i, i + 90);
    for (const row of await all<{ user_id: string }>(
      `SELECT user_id FROM workspace_members WHERE workspace_id = ? AND status = 'active' AND user_id IN (${slice.map(() => "?").join(",")})`,
      [workspaceId, ...slice],
    ))
      out.add(row.user_id);
  }
  return out;
}

export function defaultWorkspace(): Promise<WorkspaceRecord | null> {
  return localCached("ws:default", WORKSPACE_TTL_MS, async () => {
    return (await db().query.workspace.findFirst({ where: eq(workspace.isDefault, 1) })) ?? null;
  });
}

let defaultEnsured = false;

export async function ensureDefaultWorkspace(): Promise<WorkspaceRecord | null> {
  const guildId = env().WORKSPACE_DISCORD_GUILD_ID?.trim() || null;
  const existing = await defaultWorkspace();
  if (existing) {
    if (!defaultEnsured && guildId && !existing.discordGuildId) {
      const taken = await first<{ id: string }>(
        "SELECT id FROM workspace WHERE discord_guild_id = ?",
        [guildId],
      );
      if (!taken)
        await db()
          .update(workspace)
          .set({ discordGuildId: guildId, updatedAt: nowIso() })
          .where(eq(workspace.id, existing.id));
      invalidateWorkspace(existing.id);
    }
    defaultEnsured = true;
    return (await defaultWorkspace()) ?? existing;
  }
  const any = await first<{ n: number }>("SELECT COUNT(*) AS n FROM workspace");
  if ((any?.n ?? 0) > 0 || !guildId) return null;
  const now = nowIso();
  const id = newId();
  await db().batch([
    db()
      .insert(workspace)
      .values({
        id,
        name: "Easel",
        slug: "easel",
        iconFileId: null,
        settingsJson: defaultSettings(),
        discordGuildId: guildId,
        status: "active",
        isDefault: 1,
        planId: "enterprise",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing(),
    db()
      .insert(workspaceQuotas)
      .values({
        workspaceId: id,
        ...defaultQuotas(),
        maxMembers: 1000,
        maxGuests: 200,
        custom: 1,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing(),
  ] as [any, ...any[]]);
  invalidateWorkspace();
  defaultEnsured = true;
  return defaultWorkspace();
}
