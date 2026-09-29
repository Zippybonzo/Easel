import { forbidden, notFound } from "@/lib/errors";
import { eq, inArray } from "drizzle-orm";
import type { SessionUser } from "../auth/session";
import { localDeletePrefix, localGet, localSet } from "../cache/local";
import { all, db } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { teamspaceMembers, teamspaces, workspace } from "../db/schema";
import { type ComputeInput, type ShareInput, computePermission } from "./compute";
import { type PermissionLevel, atLeast } from "./types";

/**
 * Resolved levels live in the isolate rather than KV.
 *
 * The old scheme cost two KV reads (a per-user version, then the entry) plus a KV
 * write on every miss, and `filterVisiblePageIds` multiplied that by the number of
 * pages on screen. Its worst-case staleness was already the 60s entry TTL, so a
 * shorter local TTL is both cheaper and fresher; `bumpPermissionVersion` still drops
 * entries immediately in the isolate that made the change.
 */
const CACHE_TTL_MS = 30_000;

const cacheKey = (userId: string, pageId: string) => `perm:${userId}:${pageId}`;

export async function bumpPermissionVersion(userId?: string): Promise<void> {
  localDeletePrefix(userId ? `perm:${userId}:` : "perm:");
}

export type PageAccessRow = {
  id: string;
  parentType: string;
  parentId: string | null;
  teamspaceId: string | null;
  archived: number;
  kind: string;
  createdBy: string | null;
};

export async function resolvePagePermission(
  user: SessionUser | null,
  pageId: string,
  options: { skipCache?: boolean } = {},
): Promise<PermissionLevel> {
  return (await resolvePagePermissions(user, [pageId], options)).get(pageId) ?? "none";
}

const PAGE_ACCESS_SQL =
  "SELECT id, parent_type as parentType, parent_id as parentId, teamspace_id as teamspaceId, archived, kind, created_by as createdBy FROM pages WHERE id IN";

async function pageAccessRows(pageIds: string[]): Promise<Map<string, PageAccessRow>> {
  const out = new Map<string, PageAccessRow>();
  for (const slice of chunked(pageIds))
    for (const row of await all<PageAccessRow>(
      `${PAGE_ACCESS_SQL} (${placeholders(slice)})`,
      slice,
    ))
      out.set(row.id, row);
  return out;
}

async function sharesByPage(pageIds: string[]): Promise<Map<string, ShareInput[]>> {
  const out = new Map<string, ShareInput[]>();
  for (const slice of chunked(pageIds))
    for (const row of await all<ShareInput & { pageId: string }>(
      `SELECT page_id AS pageId, subject_type AS subjectType, subject_id AS subjectId, role FROM page_shares WHERE page_id IN (${placeholders(slice)})`,
      slice,
    ))
      out.set(row.pageId, [
        ...(out.get(row.pageId) ?? []),
        { subjectType: row.subjectType, subjectId: row.subjectId, role: row.role },
      ]);
  return out;
}

async function publishedPageIds(pageIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const slice of chunked(pageIds))
    for (const row of await all<{ page_id: string }>(
      `SELECT page_id FROM published_pages WHERE page_id IN (${placeholders(slice)})`,
      slice,
    ))
      out.add(row.page_id);
  return out;
}

type TeamspaceAccess = NonNullable<ComputeInput["teamspace"]>;

async function teamspacesById(ids: string[]): Promise<Map<string, TeamspaceAccess>> {
  const out = new Map<string, TeamspaceAccess>();
  for (const slice of chunked(ids))
    for (const row of await all<TeamspaceAccess>(
      `SELECT id, access, default_role AS defaultRole FROM teamspaces WHERE id IN (${placeholders(slice)})`,
      slice,
    ))
      out.set(row.id, row);
  return out;
}

async function membershipRoles(
  userId: string,
  teamspaceIds: string[],
): Promise<Map<string, NonNullable<ComputeInput["membershipRole"]>>> {
  const out = new Map<string, NonNullable<ComputeInput["membershipRole"]>>();
  for (const slice of chunked(teamspaceIds))
    for (const row of await all<{
      teamspace_id: string;
      role: NonNullable<ComputeInput["membershipRole"]>;
    }>(
      `SELECT teamspace_id, role FROM teamspace_members WHERE user_id = ? AND teamspace_id IN (${placeholders(slice)})`,
      [userId, ...slice],
    ))
      out.set(row.teamspace_id, row.role);
  return out;
}

const ROOT_ANCESTORS_SQL = (
  slots: string,
) => `WITH RECURSIVE chain(start, parent_type, parent_id, created_by, depth) AS (
  SELECT id, parent_type, parent_id, created_by, 0 FROM pages WHERE id IN (${slots})
  UNION ALL
  SELECT chain.start, p.parent_type, p.parent_id, p.created_by, chain.depth + 1
  FROM pages p JOIN chain ON p.id = chain.parent_id
  WHERE chain.parent_type IN ('page','database') AND chain.depth < 64
)
SELECT start, parent_type AS parentType, created_by AS createdBy, depth FROM chain`;

async function privateRoots(
  pages: PageAccessRow[],
): Promise<Map<string, { createdBy: string | null }>> {
  const nested = pages
    .filter((p) => !p.teamspaceId && (p.parentType === "page" || p.parentType === "database"))
    .map((p) => p.id);
  const deepest = new Map<
    string,
    { parentType: string; createdBy: string | null; depth: number }
  >();
  for (const slice of chunked(nested))
    for (const row of await all<{
      start: string;
      parentType: string;
      createdBy: string | null;
      depth: number;
    }>(ROOT_ANCESTORS_SQL(placeholders(slice)), slice))
      if ((deepest.get(row.start)?.depth ?? -1) < row.depth) deepest.set(row.start, row);
  const out = new Map<string, { createdBy: string | null }>();
  for (const [id, root] of deepest)
    if (root.parentType === "workspace_private") out.set(id, { createdBy: root.createdBy });
  return out;
}

export async function resolvePagePermissions(
  user: SessionUser | null,
  pageIds: string[],
  options: { skipCache?: boolean } = {},
): Promise<Map<string, PermissionLevel>> {
  const unique = [...new Set(pageIds)];
  const levels = new Map<string, PermissionLevel>();
  const rows = await pageAccessRows(unique);
  const pending: PageAccessRow[] = [];
  for (const id of unique) {
    const page = rows.get(id);
    const hit =
      page && user && !options.skipCache
        ? localGet<PermissionLevel>(cacheKey(user.id, id))
        : undefined;
    if (!page) levels.set(id, "none");
    else if (hit !== undefined) levels.set(id, hit);
    else pending.push(page);
  }
  if (!pending.length) return levels;

  const ids = pending.map((p) => p.id);
  const [shares, published] = await Promise.all([sharesByPage(ids), publishedPageIds(ids)]);
  const isPublished = (id: string) =>
    published.has(id) || (shares.get(id) ?? []).some((s) => s.subjectType === "public");
  if (!user) {
    for (const page of pending) levels.set(page.id, isPublished(page.id) ? "view" : "none");
    return levels;
  }

  const teamspaceIds = [
    ...new Set(pending.map((p) => p.teamspaceId).filter((id): id is string => !!id)),
  ];
  const [teamspaceRows, memberships, ws, roots] = await Promise.all([
    teamspacesById(teamspaceIds),
    membershipRoles(user.id, teamspaceIds),
    db().query.workspace.findFirst(),
    privateRoots(pending),
  ]);
  for (const page of pending) {
    const teamspace = page.teamspaceId ? (teamspaceRows.get(page.teamspaceId) ?? null) : null;
    const level = computePermission({
      user: { id: user.id, role: user.role },
      page: {
        id: page.id,
        parentType: page.parentType as ComputeInput["page"]["parentType"],
        teamspaceId: page.teamspaceId,
        createdBy: page.createdBy,
        privateRoot: roots.get(page.id) ?? null,
      },
      shares: shares.get(page.id) ?? [],
      teamspace,
      membershipRole: teamspace ? (memberships.get(teamspace.id) ?? null) : null,
      isPublished: isPublished(page.id),
      adminsSeePrivateTeamspaces: ws?.settingsJson?.adminsSeePrivateTeamspaces ?? true,
    });
    localSet(cacheKey(user.id, page.id), level, CACHE_TTL_MS);
    levels.set(page.id, level);
  }
  return levels;
}

export async function requirePermission(
  user: SessionUser | null,
  pageId: string,
  required: PermissionLevel,
): Promise<PermissionLevel> {
  const level = await resolvePagePermission(user, pageId);
  if (level === "none") throw notFound("This page does not exist, or you do not have access to it");
  if (!atLeast(level, required)) throw forbidden();
  return level;
}

export async function filterVisiblePageIds(
  user: SessionUser | null,
  pageIds: string[],
): Promise<Set<string>> {
  const out = new Set<string>();
  for (const [id, level] of await resolvePagePermissions(user, pageIds))
    if (level !== "none") out.add(id);
  return out;
}

export async function visibleTeamspaceIds(user: SessionUser): Promise<string[]> {
  if (user.role === "owner" || user.role === "admin") {
    const ws = await db().query.workspace.findFirst();
    const all = await db()
      .select({ id: teamspaces.id, access: teamspaces.access })
      .from(teamspaces);
    if (ws?.settingsJson?.adminsSeePrivateTeamspaces !== false) return all.map((t) => t.id);
    const memberships = await db()
      .select({ id: teamspaceMembers.teamspaceId })
      .from(teamspaceMembers)
      .where(eq(teamspaceMembers.userId, user.id));
    const mine = new Set(memberships.map((m) => m.id));
    return all.filter((t) => t.access !== "private" || mine.has(t.id)).map((t) => t.id);
  }
  const memberships = await db()
    .select({ id: teamspaceMembers.teamspaceId })
    .from(teamspaceMembers)
    .where(eq(teamspaceMembers.userId, user.id));
  const mine = new Set(memberships.map((m) => m.id));
  if (user.role === "guest") return [...mine];
  const open = await db()
    .select({ id: teamspaces.id })
    .from(teamspaces)
    .where(inArray(teamspaces.access, ["open", "closed"]));
  for (const t of open) mine.add(t.id);
  return [...mine];
}

export async function workspaceSettings() {
  const ws = await db().query.workspace.findFirst();
  return ws?.settingsJson ?? null;
}

export { workspace };
