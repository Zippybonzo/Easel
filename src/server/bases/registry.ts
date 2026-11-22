import type { BaseAccess, BaseSummary, MemberAccess, StorageDriver } from "@/bases/types";
import { badRequest, forbidden, notFound, unauthorized } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { getAuth } from "@/server/auth/current-user";
import type { SessionUser } from "@/server/auth/session";
import { all, first, run } from "@/server/db/client";
import { createPage, deletePagePermanently } from "@/server/db/queries/pages";
import { filterVisiblePageIds, resolvePagePermission } from "@/server/permissions";
import type { PermissionLevel } from "@/server/permissions/types";
import { isUlid } from "./ident";
import { type RecordScope, recordScopeFor } from "./restrictions";
import { SCHEMA_VERSION, type Schema, invalidateSchema, loadSchema, metaDdl } from "./schema";
import { type BaseStore, driverFor, openStore, preferredStorage } from "./store";
import { D1HttpError } from "./store/d1-http";

/**
 * A base is a page (`pages.kind = 'base'`) plus this registry row, keyed by the same id. The
 * page carries the title, icon, place in the tree, sharing and trash; the registry row says
 * where the base's own database lives.
 */
export type BaseRecord = BaseSummary & {
  databaseId: string | null;
  /** The page is in the trash (or gone), so the base is closed. */
  deletedAt: string | null;
};

type Row = {
  id: string;
  workspace_id: string;
  name: string;
  icon: string | null;
  color: string | null;
  storage: StorageDriver;
  database_id: string | null;
  member_access: MemberAccess;
  created_by: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  title: string | null;
  icon_json: string | null;
  archived: number | null;
  archived_at: string | null;
  page_updated_at: string | null;
};

const SELECT = `SELECT b.*, p.title AS title, p.icon_json AS icon_json, p.archived AS archived,
  p.archived_at AS archived_at, p.last_edited_at AS page_updated_at
  FROM bases b LEFT JOIN pages p ON p.id = b.id`;

const parseIcon = (raw: string | null): unknown => {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

const toRecord = (r: Row): BaseRecord => {
  const pageIcon = parseIcon(r.icon_json) as BaseSummary["pageIcon"];
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    name: r.title?.trim() || (r.title === null ? r.name : "Untitled base"),
    icon:
      pageIcon?.type === "emoji"
        ? String((pageIcon as unknown as { emoji: string }).emoji ?? "") || null
        : null,
    pageIcon,
    color: r.color,
    storage: r.storage,
    databaseId: r.database_id,
    memberAccess: r.member_access ?? "edit",
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt:
      r.page_updated_at && r.page_updated_at > r.updated_at ? r.page_updated_at : r.updated_at,
    // No page row means the page was purged from the trash; an archived page is in the trash.
    deletedAt:
      r.title === null && r.archived === null
        ? (r.deleted_at ?? nowIso())
        : r.archived
          ? (r.archived_at ?? nowIso())
          : r.deleted_at,
  };
};

export const toSummary = (b: BaseRecord): BaseSummary => ({
  id: b.id,
  workspaceId: b.workspaceId,
  name: b.name,
  icon: b.icon,
  pageIcon: b.pageIcon,
  color: b.color,
  storage: b.storage,
  memberAccess: b.memberAccess,
  createdBy: b.createdBy,
  createdAt: b.createdAt,
  updatedAt: b.updatedAt,
});

/** Bases in a workspace that this person can open, newest edits first. */
export async function listBases(
  workspaceId: string,
  user: SessionUser,
): Promise<(BaseRecord & { access: BaseAccess })[]> {
  const rows = (
    await all<Row>(
      `${SELECT} WHERE b.workspace_id = ? AND p.archived = 0 ORDER BY p.last_edited_at DESC LIMIT 500`,
      [workspaceId],
    )
  ).map(toRecord);
  const visible = await filterVisiblePageIds(
    user,
    rows.map((r) => r.id),
  );
  const out: (BaseRecord & { access: BaseAccess })[] = [];
  for (const r of rows) {
    if (!visible.has(r.id)) continue;
    out.push({ ...r, access: accessFromLevel(await resolvePagePermission(user, r.id)) });
  }
  return out;
}

/** Looks a base up by id; callers check access (or are system paths that already did). */
export async function getBaseById(baseId: string): Promise<BaseRecord | null> {
  if (!isUlid(baseId)) return null;
  const row = await first<Row>(`${SELECT} WHERE b.id = ?`, [baseId]);
  return row ? toRecord(row) : null;
}

export async function getBase(workspaceId: string, baseId: string): Promise<BaseRecord | null> {
  const base = await getBaseById(baseId);
  return base && base.workspaceId === workspaceId ? base : null;
}

/**
 * Page permission to base access: view and comment read records, edit edits them, full
 * access manages the structure (tables, fields, automations, forms, interfaces, sharing).
 */
export function accessFromLevel(level: PermissionLevel): BaseAccess {
  if (level === "full") return "manage";
  if (level === "edit") return "edit";
  if (level === "view" || level === "comment") return "read";
  return "none";
}

const RANK: Record<BaseAccess, number> = { none: 0, read: 1, edit: 2, manage: 3 };
export const accessAtLeast = (have: BaseAccess, need: BaseAccess) => RANK[have] >= RANK[need];

export type OpenBase = {
  base: BaseRecord;
  store: BaseStore;
  schema: Schema;
  access: BaseAccess;
  userId: string | null;
  /** This person's view of the base's restricted records (empty for system paths). */
  records: RecordScope;
};

export async function openBase(
  base: BaseRecord,
  access: BaseAccess,
  userId: string | null,
): Promise<OpenBase> {
  const store = openStore(base);
  const [schema, records] = await Promise.all([
    loadSchema(base.id, store, base.updatedAt),
    recordScopeFor(base.id, userId),
  ]);
  const open: OpenBase = { base, store, schema, access, userId, records };
  // Bases made before a storage change are brought up to date the first time they are opened.
  if (schema.version < Number(SCHEMA_VERSION))
    await (await import("./structure")).upgradeStorage(open);
  return open;
}

export async function baseAccessFor(
  user: SessionUser | null,
  base: BaseRecord,
): Promise<BaseAccess> {
  if (base.deletedAt) return "none";
  return accessFromLevel(await resolvePagePermission(user, base.id));
}

/** Checks the signed-in person's page permission on the base and opens it. */
export async function requireBase(baseId: string, need: BaseAccess): Promise<OpenBase> {
  const auth = await getAuth();
  if (!auth) throw unauthorized();
  return openBaseAs({ ...auth.user, tokenWorkspaceId: auth.tokenWorkspaceId }, baseId, need);
}

/**
 * The same, for a person known some other way: a queue job working for whoever asked
 * (src/server/ai/describe-records-job.ts), with their access checked now, not when they asked.
 */
export async function openBaseAs(
  user: Omit<SessionUser, "tokenWorkspaceId"> & { tokenWorkspaceId?: string | null },
  baseId: string,
  need: BaseAccess,
): Promise<OpenBase> {
  const auth = { user, tokenWorkspaceId: user.tokenWorkspaceId ?? null };
  const base = await getBaseById(baseId);
  if (!base || base.deletedAt) throw notFound("Base not found");
  if (auth.tokenWorkspaceId && auth.tokenWorkspaceId !== base.workspaceId)
    throw notFound("Base not found");
  const access = await baseAccessFor(auth.user as SessionUser, base);
  if (access === "none") throw notFound("Base not found");
  if (!accessAtLeast(access, need))
    throw forbidden(
      need === "manage"
        ? "You need full access to this base to change its structure"
        : "You can view this base but not edit it",
    );
  return openBase(base, access, auth.user.id);
}

/** Creates the base's page in the tree, then its database. */
export async function createBaseRecord(input: {
  workspaceId: string;
  name: string;
  icon?: unknown;
  createdBy: string;
  parentType: "teamspace" | "page" | "workspace_private";
  parentId: string | null;
}): Promise<BaseRecord> {
  const page = await createPage({
    kind: "base",
    parentType: input.parentType,
    parentId: input.parentId,
    title: input.name,
    icon: input.icon ?? null,
    actorId: input.createdBy,
    workspaceId: input.workspaceId,
  });
  const id = page.id;
  let storage: Awaited<ReturnType<typeof preferredStorage>> = "shared";
  let databaseId: string | null = null;
  try {
    storage = await preferredStorage();
    databaseId = await driverFor(storage).provision(id);
    const store = openStore({ id, storage, databaseId });
    await store.batch(metaDdl(store));
  } catch (error) {
    await driverFor(storage)
      .destroy(id, databaseId)
      .catch(() => {});
    await deletePagePermanently(id).catch(() => {});
    // Say why, rather than "Something went wrong": the person creating a base is the one
    // who can fix a missing account id or a token without D1 permission.
    if (error instanceof D1HttpError)
      throw badRequest(`Could not create this base's database. ${error.message}`);
    throw error;
  }
  const now = nowIso();
  await run(
    `INSERT INTO bases (id, workspace_id, name, icon, color, storage, database_id, member_access, created_by, created_at, updated_at)
     VALUES (?, ?, ?, NULL, NULL, ?, ?, 'edit', ?, ?, ?)`,
    [
      id,
      page.workspaceId ?? input.workspaceId,
      input.name,
      storage,
      databaseId,
      input.createdBy,
      now,
      now,
    ],
  );
  invalidateSchema(id);
  return (await getBaseById(id))!;
}

/** Marks the base's structure as changed and returns the new revision. */
export async function bumpBaseRevision(base: BaseRecord): Promise<string> {
  const at = nowIso();
  // Two changes in one millisecond must still produce different revisions.
  const revision =
    at > base.updatedAt ? at : new Date(Date.parse(base.updatedAt) + 1).toISOString();
  await run("UPDATE bases SET updated_at = ? WHERE id = ? AND workspace_id = ?", [
    revision,
    base.id,
    base.workspaceId,
  ]);
  return revision;
}

export async function touchBase(base: BaseRecord): Promise<void> {
  await run("UPDATE bases SET updated_at = ? WHERE id = ? AND workspace_id = ?", [
    nowIso(),
    base.id,
    base.workspaceId,
  ]);
}

/** Drops a base's storage for good. */
export async function purgeBase(
  base: Pick<BaseRecord, "id" | "workspaceId" | "storage" | "databaseId">,
): Promise<void> {
  await driverFor(base.storage).destroy(base.id, base.databaseId);
  await run("DELETE FROM base_tokens WHERE base_id = ? AND workspace_id = ?", [
    base.id,
    base.workspaceId,
  ]);
  await run("DELETE FROM base_schedules WHERE base_id = ? AND workspace_id = ?", [
    base.id,
    base.workspaceId,
  ]);
  await run("DELETE FROM bases WHERE id = ? AND workspace_id = ?", [base.id, base.workspaceId]);
  invalidateSchema(base.id);
}

/**
 * The daily cron purges trashed pages; a base whose page is gone has its storage destroyed
 * here. Bases in the trash keep their data, so restoring the page brings them back whole.
 */
export async function purgeDeletedBases(): Promise<number> {
  const rows = await all<{
    id: string;
    workspace_id: string;
    storage: StorageDriver;
    database_id: string | null;
  }>(
    "SELECT b.id, b.workspace_id, b.storage, b.database_id FROM bases b LEFT JOIN pages p ON p.id = b.id WHERE p.id IS NULL LIMIT 20",
  );
  for (const r of rows)
    await purgeBase({
      id: r.id,
      workspaceId: r.workspace_id,
      storage: r.storage,
      databaseId: r.database_id,
    }).catch((e) => console.error("purge base", r.id, e));
  return rows.length;
}

/** Schedules of trashed bases pause; restoring the page resumes them. */
export async function syncBaseSchedules(baseId: string, active: boolean): Promise<void> {
  await run("UPDATE base_schedules SET enabled = ? WHERE base_id = ?", [active ? 1 : 0, baseId]);
}
