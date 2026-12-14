import { badRequest, conflict, notFound } from "@/lib/errors";
import { nowIso, plusMs } from "@/lib/time";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { all, db, first } from "../db/client";
import { LIKE_ESCAPE, likeContains } from "../db/like";
import { workspace, workspaceQuotas } from "../db/schema";
import { bumpPermissionVersion } from "../permissions/resolve";
import { type PlatformAdminContext, auditEntry } from "../tenancy/platform";
import { defaultQuotas, invalidateWorkspace } from "../tenancy/workspaces";
import { type LiveUsage, liveUsage } from "./usage";

export const RESERVED_SLUGS = new Set([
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
]);

export const slugSchema = z
  .string()
  .regex(/^[a-z0-9-]{3,40}$/, "Use 3 to 40 lowercase letters, numbers or hyphens")
  .refine((s) => !RESERVED_SLUGS.has(s), "That address is reserved");

export const nameSchema = z.string().trim().min(1).max(80);

export const reasonSchema = z.string().trim().min(3).max(500);

export const quotaSchema = z.object({
  storageBytes: z
    .number()
    .int()
    .min(0)
    .max(2 ** 50),
  perFileBytes: z
    .number()
    .int()
    .min(1)
    .max(2 ** 40),
  maxPages: z.number().int().min(0).max(100_000_000),
  maxMembers: z.number().int().min(1).max(100_000),
  maxGuests: z.number().int().min(0).max(100_000),
  guestInvitesPerDay: z.number().int().min(0).max(10_000),
  exportsPerDay: z.number().int().min(0).max(1000),
  apiTokensPerUser: z.number().int().min(0).max(1000),
});

export async function assertSlugFree(slug: string, exceptWorkspaceId?: string): Promise<void> {
  const taken = await first<{ id: string }>("SELECT id FROM workspace WHERE slug = ?", [slug]);
  if (taken && taken.id !== exceptWorkspaceId) throw conflict("That address is already in use");
}

export type WorkspaceListRow = {
  id: string;
  name: string;
  slug: string;
  discord_guild_name: string | null;
  status: string;
  is_default: number;
  created_at: string;
  members: number | null;
  pages: number | null;
  storage_bytes: number | null;
  owner_name: string | null;
  /** True when the numbers were counted now because the daily rollup has none yet. */
  live?: boolean;
};

export const WORKSPACE_SORTS = ["name", "members", "pages", "storage", "created"] as const;
export type WorkspaceSort = (typeof WORKSPACE_SORTS)[number];
export const WORKSPACES_PER_PAGE = 50;

// Usage comes from the daily rollup; a workspace it hasn't reached yet sorts as empty.
const WORKSPACE_ORDER: Record<WorkspaceSort, string> = {
  name: "LOWER(w.name)",
  members: "COALESCE(u.members, -1)",
  pages: "COALESCE(u.pages, -1)",
  storage: "COALESCE(u.storage_bytes, -1)",
  created: "w.created_at",
};

export type WorkspaceListFilter = {
  q?: string;
  status?: string;
  sort?: WorkspaceSort;
  dir?: "asc" | "desc";
  /** Rows to skip. */
  offset?: number;
  limit?: number;
};

function workspaceWhere(filter: WorkspaceListFilter) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.status) {
    where.push("w.status = ?");
    params.push(filter.status);
  }
  const term = filter.q?.trim();
  if (term) {
    where.push(
      `(w.name LIKE ? ${LIKE_ESCAPE} OR w.slug LIKE ? ${LIKE_ESCAPE} OR w.discord_guild_name LIKE ? ${LIKE_ESCAPE})`,
    );
    const like = likeContains(term);
    params.push(like, like, like);
  }
  return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
}

/** How many workspaces a search finds, for the pager. */
export async function countAdminWorkspaces(filter: WorkspaceListFilter = {}): Promise<number> {
  const { clause, params } = workspaceWhere(filter);
  const row = await first<{ n: number }>(`SELECT COUNT(*) AS n FROM workspace w ${clause}`, params);
  return row?.n ?? 0;
}

export async function listAdminWorkspaces(
  filter: WorkspaceListFilter = {},
): Promise<WorkspaceListRow[]> {
  const { clause, params } = workspaceWhere(filter);
  const order = filter.sort
    ? `${WORKSPACE_ORDER[filter.sort]} ${filter.dir === "asc" ? "ASC" : "DESC"}, w.id`
    : "w.created_at DESC, w.id";
  const limit = Math.max(1, Math.min(filter.limit ?? WORKSPACES_PER_PAGE, 200));
  const offset = Math.max(0, Math.floor(filter.offset ?? 0));
  const rows = await all<WorkspaceListRow>(
    `SELECT w.id, w.name, w.slug, w.discord_guild_name, w.status, w.is_default, w.created_at,
            u.members, u.pages, u.storage_bytes,
            (SELECT COALESCE(ou.global_name, ou.username) FROM workspace_members om
               JOIN users ou ON ou.id = om.user_id
             WHERE om.workspace_id = w.id AND om.role = 'owner' AND om.status = 'active'
             ORDER BY om.joined_at LIMIT 1) AS owner_name
     FROM workspace w
     LEFT JOIN workspace_usage_daily u ON u.workspace_id = w.id
       AND u.day = (SELECT MAX(day) FROM workspace_usage_daily WHERE workspace_id = w.id)
     ${clause}
     ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  const missing = rows.filter((r) => r.members === null && r.status !== "deleted").map((r) => r.id);
  if (!missing.length) return rows;
  const live = await liveUsage(missing);
  return rows.map((r) => {
    const usage = live.get(r.id);
    return usage
      ? {
          ...r,
          members: usage.members,
          pages: usage.pages,
          storage_bytes: usage.storage_bytes,
          live: true,
        }
      : r;
  });
}

export async function getAdminWorkspace(id: string) {
  const ws = await db().query.workspace.findFirst({ where: eq(workspace.id, id) });
  if (!ws) throw notFound();
  const [quotaRow, usage, members] = await Promise.all([
    db().query.workspaceQuotas.findFirst({ where: eq(workspaceQuotas.workspaceId, id) }),
    all<{
      day: string;
      pages: number;
      database_rows: number;
      files: number;
      storage_bytes: number;
      members: number;
      guests: number;
      active_1d: number;
      active_30d: number;
      edits: number;
    }>(
      `SELECT day, pages, database_rows, files, storage_bytes, members, guests, active_1d, active_30d, edits
       FROM workspace_usage_daily WHERE workspace_id = ? ORDER BY day DESC LIMIT 30`,
      [id],
    ),
    all<{ user_id: string; role: string; username: string; global_name: string | null }>(
      `SELECT m.user_id, m.role, u.username, u.global_name
       FROM workspace_members m JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = ? AND m.status = 'active'
       ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'member' THEN 2 ELSE 3 END, u.username
       LIMIT 200`,
      [id],
    ),
  ]);
  const quotas = quotaRow
    ? {
        storageBytes: quotaRow.storageBytes,
        perFileBytes: quotaRow.perFileBytes,
        maxPages: quotaRow.maxPages,
        maxMembers: quotaRow.maxMembers,
        maxGuests: quotaRow.maxGuests,
        guestInvitesPerDay: quotaRow.guestInvitesPerDay,
        exportsPerDay: quotaRow.exportsPerDay,
        apiTokensPerUser: quotaRow.apiTokensPerUser,
      }
    : defaultQuotas();
  const live: LiveUsage | null = usage.length ? null : ((await liveUsage([id])).get(id) ?? null);
  const pendingRequest = await first<{ id: string; requested_by: string }>(
    "SELECT id, requested_by FROM workspace_requests WHERE workspace_id = ? LIMIT 1",
    [id],
  );
  return {
    workspace: ws,
    quotas,
    quotasCustom: !!quotaRow?.custom,
    usage: usage.reverse(),
    members,
    live,
    request: pendingRequest,
  };
}

export async function updateQuotas(
  actor: PlatformAdminContext,
  id: string,
  quotas: z.infer<typeof quotaSchema>,
  ip: string | null,
) {
  const detail = await getAdminWorkspace(id);
  const now = nowIso();
  await db().batch([
    db()
      .insert(workspaceQuotas)
      .values({
        workspaceId: id,
        ...quotas,
        custom: 1,
        updatedBy: actor.user.id,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: workspaceQuotas.workspaceId,
        set: { ...quotas, custom: 1, updatedBy: actor.user.id, updatedAt: now },
      }),
    auditEntry(actor, {
      action: "workspace.quotas",
      targetType: "workspace",
      targetId: id,
      workspaceId: id,
      metadata: { before: detail.quotas, after: quotas },
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
  invalidateWorkspace(id);
}

export async function renameWorkspace(
  actor: PlatformAdminContext,
  id: string,
  change: { name?: string; slug?: string },
  ip: string | null,
) {
  const { workspace: ws } = await getAdminWorkspace(id);
  const next = { name: change.name ?? ws.name, slug: change.slug ?? ws.slug };
  if (next.slug !== ws.slug) await assertSlugFree(next.slug, id);
  await db().batch([
    db()
      .update(workspace)
      .set({ ...next, updatedAt: nowIso() })
      .where(eq(workspace.id, id)),
    auditEntry(actor, {
      action: "workspace.rename",
      targetType: "workspace",
      targetId: id,
      workspaceId: id,
      metadata: { before: { name: ws.name, slug: ws.slug }, after: next },
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
  invalidateWorkspace(id);
}

export const statusActions = ["suspend", "restore", "delete", "undelete"] as const;
export type StatusAction = (typeof statusActions)[number];

export const PURGE_DELAY_MS = 30 * 86_400_000;

export async function changeWorkspaceStatus(
  actor: PlatformAdminContext,
  id: string,
  action: StatusAction,
  reason: string | undefined,
  ip: string | null,
) {
  const { workspace: ws } = await getAdminWorkspace(id);
  const now = nowIso();
  const base = { statusChangedAt: now, statusChangedBy: actor.user.id, updatedAt: now };
  let set: Partial<typeof workspace.$inferInsert>;
  let from: string;
  if (action === "suspend") {
    if (!reason) throw badRequest("A reason is required");
    if (ws.status !== "active") throw conflict("Only active workspaces can be suspended");
    if (ws.isDefault) throw badRequest("The default workspace cannot be suspended");
    from = "active";
    set = { ...base, status: "suspended", statusReason: reason };
  } else if (action === "restore") {
    if (ws.status !== "suspended") throw conflict("Only suspended workspaces can be restored");
    from = "suspended";
    set = { ...base, status: "active", statusReason: null };
  } else if (action === "delete") {
    if (!reason) throw badRequest("A reason is required");
    if (ws.status === "deleted") throw conflict("Already deleted");
    if (ws.isDefault) throw badRequest("The default workspace cannot be deleted");
    from = ws.status;
    set = {
      ...base,
      status: "deleted",
      statusReason: reason,
      deletedAt: now,
      purgeAfter: plusMs(PURGE_DELAY_MS),
    };
  } else {
    if (ws.status !== "deleted" || !ws.purgeAfter || ws.purgeAfter <= now)
      throw conflict("This workspace can no longer be restored");
    from = "deleted";
    set = { ...base, status: "active", statusReason: null, deletedAt: null, purgeAfter: null };
  }
  await db().batch([
    db()
      .update(workspace)
      .set(set)
      .where(and(eq(workspace.id, id), eq(workspace.status, from as "active"))),
    auditEntry(actor, {
      action: `workspace.${action}`,
      targetType: "workspace",
      targetId: id,
      workspaceId: id,
      reason: reason ?? null,
      metadata: { from, to: set.status },
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
  invalidateWorkspace(id);
  await bumpPermissionVersion();
}
