import { forbidden, notFound } from "@/lib/errors";
import { cache } from "react";
import { type SessionUser, boundWorkspaceId } from "../auth/session";
import { localDeletePrefix, localGet, localSet } from "../cache/local";
import { all } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import type { WorkspaceRole } from "../db/schema";
import { getMembership, getWorkspaceById, isUsable } from "../tenancy/workspaces";
import { publicSharingEnabled } from "../workspace-policy";
import { type ComputeInput, type ShareInput, computePermission } from "./compute";
import { type PermissionLevel, atLeast, lowest } from "./types";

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

const cacheKey = (
  user: Pick<SessionUser, "id" | "inspect" | "tokenWorkspaceId">,
  pageId: string,
) =>
  user.inspect
    ? `perm:${user.id}:i:${user.inspect.workspaceId}:${pageId}`
    : user.tokenWorkspaceId
      ? `perm:${user.id}:t:${user.tokenWorkspaceId}:${pageId}`
      : `perm:${user.id}:${pageId}`;

export async function bumpPermissionVersion(userId?: string): Promise<void> {
  localDeletePrefix(userId ? `perm:${userId}:` : "perm:");
}

export type PageAccessRow = {
  id: string;
  workspaceId: string | null;
  parentType: string;
  parentId: string | null;
  teamspaceId: string | null;
  archived: number;
  kind: string;
  createdBy: string | null;
};

const resolveOncePerRender = cache(
  async (user: SessionUser | null, pageId: string): Promise<PermissionLevel> =>
    (await resolvePagePermissions(user, [pageId])).get(pageId) ?? "none",
);

export async function resolvePagePermission(
  user: SessionUser | null,
  pageId: string,
  options: { skipCache?: boolean } = {},
): Promise<PermissionLevel> {
  if (!options.skipCache) return resolveOncePerRender(user, pageId);
  return (await resolvePagePermissions(user, [pageId], options)).get(pageId) ?? "none";
}

const PAGE_ACCESS_SQL =
  "SELECT id, workspace_id as workspaceId, parent_type as parentType, parent_id as parentId, teamspace_id as teamspaceId, archived, kind, created_by as createdBy FROM pages WHERE id IN";

async function inChunks<T>(ids: string[], query: (slice: string[]) => Promise<T[]>): Promise<T[]> {
  const slices = chunked(ids);
  if (slices.length === 1) return query(slices[0]!);
  return (await Promise.all(slices.map(query))).flat();
}

async function pageAccessRows(pageIds: string[]): Promise<Map<string, PageAccessRow>> {
  const out = new Map<string, PageAccessRow>();
  for (const row of await inChunks(pageIds, (slice) =>
    all<PageAccessRow>(`${PAGE_ACCESS_SQL} (${placeholders(slice)})`, slice),
  ))
    out.set(row.id, row);
  return out;
}

async function sharesByPage(pageIds: string[]): Promise<Map<string, ShareInput[]>> {
  const out = new Map<string, ShareInput[]>();
  for (const row of await inChunks(pageIds, (slice) =>
    all<Omit<ShareInput, "inherited"> & { pageId: string; inherited: number }>(
      `SELECT page_id AS pageId, subject_type AS subjectType, subject_id AS subjectId, role, inherited, source_page_id AS sourcePageId FROM page_shares WHERE page_id IN (${placeholders(slice)})`,
      slice,
    ),
  ))
    out.set(row.pageId, [
      ...(out.get(row.pageId) ?? []),
      {
        subjectType: row.subjectType,
        subjectId: row.subjectId,
        role: row.role,
        inherited: !!row.inherited,
        sourcePageId: row.sourcePageId,
      },
    ]);
  return out;
}

const ANCESTRY_SQL = (
  slots: string,
) => `WITH RECURSIVE chain(start, id, parent_type, parent_id, depth) AS (
  SELECT id, id, parent_type, parent_id, 0 FROM pages WHERE id IN (${slots})
  UNION ALL
  SELECT chain.start, p.id, p.parent_type, p.parent_id, chain.depth + 1
  FROM pages p JOIN chain ON p.id = chain.parent_id
  WHERE chain.parent_type IN ('page','database') AND chain.depth < 64
)
SELECT start, id, depth FROM chain`;

/**
 * Each page's chain of ids, itself first, for the pages where it decides whether the viewer was
 * added to a restricted page: the restriction is inherited and the viewer's own share came from
 * somewhere else. Every other page skips the walk.
 */
async function ancestryFor(
  userId: string,
  shares: Map<string, ShareInput[]>,
): Promise<Map<string, string[]>> {
  const needed: string[] = [];
  for (const [pageId, list] of shares) {
    const restriction = list.find((s) => s.subjectType === "restricted");
    const own = list.find((s) => s.subjectType === "user" && s.subjectId === userId);
    if (restriction?.inherited && own?.inherited && own.sourcePageId !== restriction.sourcePageId)
      needed.push(pageId);
  }
  const out = new Map<string, string[]>();
  if (!needed.length) return out;
  const rows = await inChunks(needed, (slice) =>
    all<{ start: string; id: string; depth: number }>(ANCESTRY_SQL(placeholders(slice)), slice),
  );
  rows.sort((a, b) => a.depth - b.depth);
  for (const row of rows) out.set(row.start, [...(out.get(row.start) ?? []), row.id]);
  return out;
}

async function publishedPageIds(pageIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const row of await inChunks(pageIds, (slice) =>
    all<{ page_id: string }>(
      `SELECT page_id FROM published_pages WHERE page_id IN (${placeholders(slice)})`,
      slice,
    ),
  ))
    out.add(row.page_id);
  return out;
}

type TeamspaceAccess = NonNullable<ComputeInput["teamspace"]> & { workspaceId: string | null };

async function teamspacesById(ids: string[]): Promise<Map<string, TeamspaceAccess>> {
  const out = new Map<string, TeamspaceAccess>();
  for (const row of await inChunks(ids, (slice) =>
    all<TeamspaceAccess>(
      `SELECT id, access, default_role AS defaultRole, workspace_id AS workspaceId FROM teamspaces WHERE id IN (${placeholders(slice)})`,
      slice,
    ),
  ))
    out.set(row.id, row);
  return out;
}

async function membershipRoles(
  userId: string,
  teamspaceIds: string[],
): Promise<Map<string, NonNullable<ComputeInput["membershipRole"]>>> {
  const out = new Map<string, NonNullable<ComputeInput["membershipRole"]>>();
  for (const row of await inChunks(teamspaceIds, (slice) =>
    all<{ teamspace_id: string; role: NonNullable<ComputeInput["membershipRole"]> }>(
      `SELECT teamspace_id, role FROM teamspace_members WHERE user_id = ? AND teamspace_id IN (${placeholders(slice)})`,
      [userId, ...slice],
    ),
  ))
    out.set(row.teamspace_id, row.role);
  return out;
}

async function workspaceRoles(
  userId: string,
  workspaceIds: string[],
): Promise<Map<string, WorkspaceRole | null>> {
  const roles = new Map<string, WorkspaceRole | null>();
  await Promise.all(
    workspaceIds.map(async (wsId) => {
      const membership = await getMembership(wsId, userId);
      roles.set(wsId, membership?.status === "active" ? membership.role : null);
    }),
  );
  return roles;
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
  for (const row of await inChunks(nested, (slice) =>
    all<{ start: string; parentType: string; createdBy: string | null; depth: number }>(
      ROOT_ANCESTORS_SQL(placeholders(slice)),
      slice,
    ),
  ))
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
  const misses: string[] = [];
  for (const id of unique) {
    const hit =
      user && !options.skipCache ? localGet<PermissionLevel>(cacheKey(user, id)) : undefined;
    if (hit !== undefined) levels.set(id, hit);
    else misses.push(id);
  }
  if (!misses.length) return levels;

  const rows = await pageAccessRows(misses);
  const pending: PageAccessRow[] = [];
  for (const id of misses) {
    const page = rows.get(id);
    if (page) pending.push(page);
    else levels.set(id, "none");
  }
  if (!pending.length) return levels;

  const ids = pending.map((p) => p.id);
  const workspaceIds = [
    ...new Set(pending.map((p) => p.workspaceId).filter((id): id is string => !!id)),
  ];
  const bound = boundWorkspaceId(user);
  const scope = Promise.all(workspaceIds.map((id) => getWorkspaceById(id))).then(
    async (workspaces) => {
      const usableWorkspaces = new Map(
        workspaces
          .filter((w) => w && isUsable(w) && (!bound || w.id === bound))
          .map((w) => [w!.id, w!]),
      );
      const inUsableWorkspace = pending.filter(
        (page) => page.workspaceId && usableWorkspaces.has(page.workspaceId),
      );
      if (!user) return { usableWorkspaces, inUsableWorkspace, access: null };
      const teamspaceIds = [
        ...new Set(inUsableWorkspace.map((p) => p.teamspaceId).filter((id): id is string => !!id)),
      ];
      const [roles, teamspaceRows, memberships, roots] = await Promise.all([
        workspaceRoles(user.id, [...usableWorkspaces.keys()]),
        teamspacesById(teamspaceIds),
        membershipRoles(user.id, teamspaceIds),
        privateRoots(inUsableWorkspace),
      ]);
      return {
        usableWorkspaces,
        inUsableWorkspace,
        access: { roles, teamspaceRows, memberships, roots },
      };
    },
  );
  const [shares, published, { usableWorkspaces, inUsableWorkspace, access }] = await Promise.all([
    sharesByPage(ids),
    publishedPageIds(ids),
    scope,
  ]);
  const sharingOff = new Set(
    [...usableWorkspaces.values()]
      .filter((ws) => !publicSharingEnabled(ws.settingsJson))
      .map((ws) => ws.id),
  );
  const workspaceOf = new Map(pending.map((p) => [p.id, p.workspaceId ?? ""]));
  const isPublished = (id: string) =>
    !sharingOff.has(workspaceOf.get(id) ?? "") &&
    (published.has(id) || (shares.get(id) ?? []).some((s) => s.subjectType === "public"));
  for (const page of pending)
    if (!page.workspaceId || !usableWorkspaces.has(page.workspaceId)) levels.set(page.id, "none");
  if (!user || !access) {
    for (const page of inUsableWorkspace)
      levels.set(page.id, isPublished(page.id) ? "view" : "none");
    return levels;
  }

  const { roles, teamspaceRows, memberships, roots } = access;
  const ancestry = await ancestryFor(user.id, shares);
  for (const page of inUsableWorkspace) {
    const ws = usableWorkspaces.get(page.workspaceId!)!;
    const role = roles.get(ws.id) ?? null;
    const row = page.teamspaceId ? (teamspaceRows.get(page.teamspaceId) ?? null) : null;
    const teamspace = row && row.workspaceId === page.workspaceId ? row : null;
    const computed = computePermission({
      user: role ? { id: user.id, role } : null,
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
      adminsSeePrivateTeamspaces: ws.settingsJson?.adminsSeePrivateTeamspaces ?? true,
      ancestry: ancestry.get(page.id),
    });
    const level = user.inspect ? lowest(computed, "view") : computed;
    localSet(cacheKey(user, page.id), level, CACHE_TTL_MS);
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

export async function visibleTeamspaceIds(ctx: {
  user: { id: string };
  workspace: { id: string; settingsJson: { adminsSeePrivateTeamspaces?: boolean } | null };
  role: WorkspaceRole;
}): Promise<string[]> {
  if (ctx.role === "guest") return [];
  const all_ = await all<{ id: string; access: string; mine: number }>(
    `SELECT t.id, t.access, EXISTS (SELECT 1 FROM teamspace_members m WHERE m.teamspace_id = t.id AND m.user_id = ?) AS mine
     FROM teamspaces t WHERE t.workspace_id = ?`,
    [ctx.user.id, ctx.workspace.id],
  );
  const adminSeesAll =
    (ctx.role === "owner" || ctx.role === "admin") &&
    ctx.workspace.settingsJson?.adminsSeePrivateTeamspaces !== false;
  return all_.filter((t) => adminSeesAll || t.access !== "private" || t.mine).map((t) => t.id);
}
