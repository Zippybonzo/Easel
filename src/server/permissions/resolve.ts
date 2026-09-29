import { forbidden, notFound } from "@/lib/errors";
import { and, eq, inArray, or } from "drizzle-orm";
import type { SessionUser } from "../auth/session";
import { localCached, localDeletePrefix, localSet } from "../cache/local";
import { db, first } from "../db/client";
import {
  pageShares,
  pages,
  publishedPages,
  teamspaceMembers,
  teamspaces,
  workspace,
} from "../db/schema";
import { computePermission } from "./compute";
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
  const page = (await first<PageAccessRow>(
    "SELECT id, parent_type as parentType, parent_id as parentId, teamspace_id as teamspaceId, archived, kind, created_by as createdBy FROM pages WHERE id = ?",
    [pageId],
  )) as PageAccessRow | null;
  if (!page) return "none";

  if (!user) return (await isPubliclyVisible(page)) ? "view" : "none";

  const key = cacheKey(user.id, pageId);
  if (options.skipCache) {
    const level = await computeLevel(user, page);
    localSet(key, level, CACHE_TTL_MS);
    return level;
  }
  return localCached(key, CACHE_TTL_MS, () => computeLevel(user, page));
}

const ROOT_ANCESTOR_SQL = `WITH RECURSIVE chain(id, parent_type, parent_id, created_by, depth) AS (
  SELECT id, parent_type, parent_id, created_by, 0 FROM pages WHERE id = ?
  UNION ALL
  SELECT p.id, p.parent_type, p.parent_id, p.created_by, chain.depth + 1
  FROM pages p JOIN chain ON p.id = chain.parent_id
  WHERE chain.parent_type IN ('page','database') AND chain.depth < 64
)
SELECT parent_type AS parentType, created_by AS createdBy FROM chain ORDER BY depth DESC LIMIT 1`;

export async function privateRootOf(
  page: Pick<PageAccessRow, "id" | "parentType" | "teamspaceId">,
): Promise<{ createdBy: string | null } | null> {
  if (page.teamspaceId) return null;
  if (page.parentType !== "page" && page.parentType !== "database") return null;
  const root = await first<{ parentType: string; createdBy: string | null }>(ROOT_ANCESTOR_SQL, [
    page.id,
  ]);
  return root?.parentType === "workspace_private" ? { createdBy: root.createdBy } : null;
}

async function computeLevel(user: SessionUser, page: PageAccessRow): Promise<PermissionLevel> {
  const explicit = await db().select().from(pageShares).where(eq(pageShares.pageId, page.id));

  const teamspaceRow = page.teamspaceId
    ? ((await db().query.teamspaces.findFirst({ where: eq(teamspaces.id, page.teamspaceId) })) ??
      null)
    : null;

  const membership =
    teamspaceRow &&
    (await db().query.teamspaceMembers.findFirst({
      where: and(
        eq(teamspaceMembers.teamspaceId, teamspaceRow.id),
        eq(teamspaceMembers.userId, user.id),
      ),
    }));

  const ws = await db().query.workspace.findFirst();

  return computePermission({
    user: { id: user.id, role: user.role },
    page: {
      id: page.id,
      parentType: page.parentType as any,
      teamspaceId: page.teamspaceId,
      createdBy: page.createdBy,
      privateRoot: await privateRootOf(page),
    },
    shares: explicit.map((s) => ({
      subjectType: s.subjectType,
      subjectId: s.subjectId,
      role: s.role,
    })),
    teamspace: teamspaceRow
      ? {
          id: teamspaceRow.id,
          access: teamspaceRow.access,
          defaultRole: teamspaceRow.defaultRole,
        }
      : null,
    membershipRole: membership ? membership.role : null,
    isPublished: await isPubliclyVisible(page),
    adminsSeePrivateTeamspaces: ws?.settingsJson?.adminsSeePrivateTeamspaces ?? true,
  });
}

export async function isPubliclyVisible(page: PageAccessRow): Promise<boolean> {
  const published = await db().query.publishedPages.findFirst({
    where: eq(publishedPages.pageId, page.id),
  });
  if (published) return true;
  const share = await db().query.pageShares.findFirst({
    where: and(eq(pageShares.pageId, page.id), eq(pageShares.subjectType, "public")),
  });
  return !!share;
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
  const results = await Promise.all(
    pageIds.map(async (id) => [id, await resolvePagePermission(user, id)] as const),
  );
  for (const [id, level] of results) if (level !== "none") out.add(id);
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
