import { badRequest, forbidden, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { type SessionUser, toSessionUser } from "@/server/auth/session";
import { localDelete, localGet, localSet } from "@/server/cache/local";
import { env, waitUntil } from "@/server/cf";
import { all, db, first, raw } from "@/server/db/client";
import { chunked, placeholders } from "@/server/db/in-list";
import { loadProperties, loadView } from "@/server/db/queries/database";
import { users } from "@/server/db/schema";
import { requirePermission } from "@/server/permissions/resolve";
import { getMembership, getWorkspaceById, isUsable } from "@/server/tenancy/workspaces";
import { eq } from "drizzle-orm";
import { DATE_PROPERTY_TYPES, collectEvents } from "./events";
import { type IcsEvent, buildCalendar } from "./ics";
import { generateFeedToken, hashFeedToken } from "./tokens";

const DAY_MS = 86400000;
const PAST_DAYS = 90;
const FUTURE_DAYS = 365;
export const MAX_FEED_EVENTS = 2000;
const MAX_ACTIVE_FEEDS = 50;
const PRIVATE_TTL_MS = 5 * 60_000;
const ACCESS_WRITE_MS = 60 * 60_000;

export type FeedRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  database_id: string;
  view_id: string;
  property_id: string;
  token_hash: string;
  kind: "private" | "public";
  created_at: string;
  last_accessed_at: string | null;
  revoked_at: string | null;
};

export type FeedSummary = {
  id: string;
  kind: "private" | "public";
  viewId: string;
  databaseId: string;
  databaseTitle: string;
  viewName: string;
  createdAt: string;
  lastAccessedAt: string | null;
  mine: boolean;
};

const cacheKey = (hash: string) => `ics:${hash}`;

export const feedUrl = (token: string): string =>
  `${env().APP_URL.replace(/\/+$/, "")}/api/ics/${token}.ics`;

async function issueFeed(input: {
  workspaceId: string;
  userId: string;
  databaseId: string;
  viewId: string;
  propertyId: string;
  kind: "private" | "public";
}): Promise<{ id: string; token: string }> {
  const token = generateFeedToken();
  const hash = await hashFeedToken(token);
  const id = newId();
  const now = nowIso();
  const stale = await all<{ token_hash: string }>(
    "SELECT token_hash FROM calendar_feeds WHERE workspace_id = ? AND user_id = ? AND view_id = ? AND kind = ? AND revoked_at IS NULL",
    [input.workspaceId, input.userId, input.viewId, input.kind],
  );
  const active = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM calendar_feeds WHERE workspace_id = ? AND user_id = ? AND revoked_at IS NULL",
    [input.workspaceId, input.userId],
  );
  if ((active?.n ?? 0) - stale.length >= MAX_ACTIVE_FEEDS)
    throw forbidden("You have too many calendar links. Revoke one you no longer use.");
  await raw().batch([
    raw()
      .prepare(
        "UPDATE calendar_feeds SET revoked_at = ? WHERE workspace_id = ? AND user_id = ? AND view_id = ? AND kind = ? AND revoked_at IS NULL",
      )
      .bind(now, input.workspaceId, input.userId, input.viewId, input.kind),
    raw()
      .prepare(
        "INSERT INTO calendar_feeds (id, workspace_id, user_id, database_id, view_id, property_id, token_hash, kind, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(
        id,
        input.workspaceId,
        input.userId,
        input.databaseId,
        input.viewId,
        input.propertyId,
        hash,
        input.kind,
        now,
      ),
  ]);
  for (const row of stale) localDelete(cacheKey(row.token_hash));
  return { id, token };
}

export async function createFeed(input: {
  workspaceId: string;
  user: SessionUser;
  viewId: string;
  kind: "private" | "public";
}): Promise<{ id: string; token: string; url: string }> {
  const view = await loadView(input.viewId).catch(() => null);
  if (!view) throw notFound("View not found");
  const owner = await first<{ workspace_id: string | null; kind: string }>(
    "SELECT workspace_id, kind FROM pages WHERE id = ?",
    [view.databaseId],
  );
  if (!owner || owner.workspace_id !== input.workspaceId || owner.kind !== "database")
    throw notFound("View not found");
  await requirePermission(input.user, view.databaseId, "view");
  if (view.layout !== "calendar") throw badRequest("Only calendar views can be subscribed to");
  const props = await loadProperties(view.databaseId);
  const dated = props.filter((p) => (DATE_PROPERTY_TYPES as readonly string[]).includes(p.type));
  const chosen = dated.find((p) => p.id === view.options.dateProperty) ?? dated[0];
  if (!chosen) throw badRequest("Add a date property to this database first");
  const issued = await issueFeed({
    workspaceId: input.workspaceId,
    userId: input.user.id,
    databaseId: view.databaseId,
    viewId: view.id,
    propertyId: chosen.id,
    kind: input.kind,
  });
  return { ...issued, url: feedUrl(issued.token) };
}

export async function rotateFeed(input: {
  workspaceId: string;
  userId: string;
  feedId: string;
  admin: boolean;
}): Promise<{ id: string; token: string; url: string }> {
  const feed = await manageableFeed(input);
  const issued = await issueFeed({
    workspaceId: feed.workspace_id,
    userId: feed.user_id,
    databaseId: feed.database_id,
    viewId: feed.view_id,
    propertyId: feed.property_id,
    kind: feed.kind,
  });
  return { ...issued, url: feedUrl(issued.token) };
}

async function manageableFeed(input: {
  workspaceId: string;
  userId: string;
  feedId: string;
  admin: boolean;
}): Promise<FeedRow> {
  const feed = await first<FeedRow>(
    "SELECT * FROM calendar_feeds WHERE id = ? AND workspace_id = ? AND revoked_at IS NULL",
    [input.feedId, input.workspaceId],
  );
  if (!feed) throw notFound("Calendar link not found");
  const allowed = feed.user_id === input.userId || (input.admin && feed.kind === "public");
  if (!allowed) throw notFound("Calendar link not found");
  return feed;
}

export async function revokeFeed(input: {
  workspaceId: string;
  userId: string;
  feedId: string;
  admin: boolean;
}): Promise<void> {
  const feed = await manageableFeed(input);
  await raw()
    .prepare("UPDATE calendar_feeds SET revoked_at = ? WHERE id = ?")
    .bind(nowIso(), feed.id)
    .run();
  localDelete(cacheKey(feed.token_hash));
}

export async function listFeeds(input: {
  workspaceId: string;
  userId: string;
  admin: boolean;
  viewId?: string | null;
}): Promise<FeedSummary[]> {
  const rows = await all<FeedRow & { database_title: string | null; view_name: string | null }>(
    `SELECT f.*, p.title AS database_title, v.name AS view_name
     FROM calendar_feeds f
     LEFT JOIN pages p ON p.id = f.database_id
     LEFT JOIN views v ON v.id = f.view_id
     WHERE f.workspace_id = ? AND f.revoked_at IS NULL
       AND (f.user_id = ? OR (? = 1 AND f.kind = 'public'))
       ${input.viewId ? "AND f.view_id = ?" : ""}
     ORDER BY f.created_at DESC LIMIT 200`,
    [input.workspaceId, input.userId, input.admin ? 1 : 0, ...(input.viewId ? [input.viewId] : [])],
  );
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    viewId: r.view_id,
    databaseId: r.database_id,
    databaseTitle: r.database_title || "Untitled",
    viewName: r.view_name || "Calendar",
    createdAt: r.created_at,
    lastAccessedAt: r.last_accessed_at,
    mine: r.user_id === input.userId,
  }));
}

export async function feedByToken(token: string): Promise<FeedRow | null> {
  const feed = await first<FeedRow>("SELECT * FROM calendar_feeds WHERE token_hash = ?", [
    await hashFeedToken(token),
  ]);
  return feed && !feed.revoked_at ? feed : null;
}

function touchAccessed(feedId: string): void {
  const key = `icsacc:${feedId}`;
  if (localGet<boolean>(key)) return;
  localSet(key, true, ACCESS_WRITE_MS);
  const now = nowIso();
  const cutoff = new Date(Date.now() - ACCESS_WRITE_MS).toISOString();
  waitUntil(
    raw()
      .prepare(
        "UPDATE calendar_feeds SET last_accessed_at = ? WHERE id = ? AND (last_accessed_at IS NULL OR last_accessed_at < ?)",
      )
      .bind(now, feedId, cutoff)
      .run(),
  );
}

async function publishedSlugs(pageIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const slice of chunked(pageIds))
    for (const row of await all<{ page_id: string; slug: string }>(
      `SELECT page_id, slug FROM published_pages WHERE page_id IN (${placeholders(slice)})`,
      slice,
    ))
      out.set(row.page_id, row.slug);
  return out;
}

export type RenderedFeed = { body: string; kind: "private" | "public" };

async function renderFeed(feed: FeedRow): Promise<string | null> {
  const workspace = await getWorkspaceById(feed.workspace_id);
  if (!workspace || !isUsable(workspace)) return null;
  let viewer: SessionUser | null = null;
  if (feed.kind === "private") {
    const membership = await getMembership(workspace.id, feed.user_id);
    if (!membership || membership.status !== "active") return null;
    const user = await db().query.users.findFirst({ where: eq(users.id, feed.user_id) });
    if (!user || user.bannedAt || user.disabled) return null;
    viewer = toSessionUser(user);
  }
  const view = await loadView(feed.view_id).catch(() => null);
  if (!view || view.databaseId !== feed.database_id) return null;
  const now = Date.now();
  const { events } = await collectEvents({
    workspaceId: workspace.id,
    viewer,
    sources: [
      {
        databaseId: feed.database_id,
        propertyId: feed.property_id,
        endPropertyId: view.options.endDateProperty ?? null,
        filter: view.filter ?? null,
      },
    ],
    from: new Date(now - PAST_DAYS * DAY_MS).toISOString(),
    to: new Date(now + FUTURE_DAYS * DAY_MS).toISOString(),
    limitPerSource: MAX_FEED_EVENTS,
    maxEvents: MAX_FEED_EVENTS,
    weekStart: workspace.settingsJson?.startWeekOn,
  });
  const origin = env().APP_URL.replace(/\/+$/, "");
  const host = new URL(origin).host;
  const slugs = feed.kind === "public" ? await publishedSlugs(events.map((e) => e.id)) : new Map();
  const title = await first<{ title: string }>("SELECT title FROM pages WHERE id = ?", [
    feed.database_id,
  ]);
  const ics: IcsEvent[] = events.map((e) => ({
    uid: `${e.id}@${host}`,
    summary: e.title,
    start: e.start,
    end: e.end,
    allDay: e.allDay,
    url: slugs.has(e.id) ? `${origin}/p/${workspace.slug}/${slugs.get(e.id)}` : `${origin}/${e.id}`,
    lastModified: e.lastModified,
  }));
  return buildCalendar({
    name: `${title?.title || "Untitled"} - ${view.name}`,
    events: ics,
  });
}

export async function serveFeed(token: string): Promise<RenderedFeed | null> {
  const hash = await hashFeedToken(token);
  const cached = localGet<RenderedFeed & { feedId: string }>(cacheKey(hash));
  if (cached) {
    touchAccessed(cached.feedId);
    return cached;
  }
  const feed = await first<FeedRow>("SELECT * FROM calendar_feeds WHERE token_hash = ?", [hash]);
  if (!feed || feed.revoked_at) return null;
  const body = await renderFeed(feed);
  if (body === null) return null;
  const rendered = { body, kind: feed.kind, feedId: feed.id };
  localSet(cacheKey(hash), rendered, PRIVATE_TTL_MS);
  touchAccessed(feed.id);
  return rendered;
}
