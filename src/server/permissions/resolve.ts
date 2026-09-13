import { forbidden, notFound } from "@/lib/errors";
import { and, eq, inArray, or } from "drizzle-orm";
import type { SessionUser } from "../auth/session";
import { env } from "../cf";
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

const CACHE_TTL = 60;

const cacheKey = (userId: string, pageId: string, version: number) =>
  `perm:${userId}:${version}:${pageId}`;

async function permVersion(userId: string): Promise<number> {
  return Number((await env().CACHE.get(`permver:${userId}`)) ?? 0);
}

export async function bumpPermissionVersion(userId?: string): Promise<void> {
  const cache = env().CACHE;
  if (userId) {
    const v = Number((await cache.get(`permver:${userId}`)) ?? 0) + 1;
    await cache.put(`permver:${userId}`, String(v));
    return;
  }
  const v = Number((await cache.get("permver:global")) ?? 0) + 1;
  await cache.put("permver:global", String(v));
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

  const version = await permVersion(user.id);
  const key = cacheKey(user.id, pageId, version);
  if (!options.skipCache) {
    const cached = await env().CACHE.get(key);
    if (cached) return cached as PermissionLevel;
  }

  const level = await computeLevel(user, page);
  await env().CACHE.put(key, level, { expirationTtl: CACHE_TTL });
  return level;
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
