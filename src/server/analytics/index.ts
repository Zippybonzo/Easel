import { DAY, dayKey, iso } from "@/lib/time";
import { localGet, localSet } from "../cache/local";
import { all, raw } from "../db/client";

export const ANALYTICS_RANGES = [7, 28, 90] as const;
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];
export const ANALYTICS_RETENTION_DAYS = 180;

const THROTTLE_MS = 5 * 60_000;
const EDITORS_LIMIT = 10;

const ENABLED_SQL =
  "COALESCE(json_extract(w.settings_json, '$.pageAnalyticsEnabled'), 1) <> 0 AND w.status = 'active'";

export type AnalyticsEditor = {
  userId: string;
  name: string;
  avatarUrl: string | null;
  lastEditedAt: string;
  edits: number;
};

export type PageAnalytics = {
  enabled: true;
  range: AnalyticsRange;
  totals: { views: number; uniqueViewers: number; edits: number };
  daily: { day: string; views: number; edits: number }[];
  creator: { userId: string; name: string; avatarUrl: string | null; createdAt: string } | null;
  createdAt: string;
  editors: AnalyticsEditor[];
};

export const parseRange = (value: unknown): AnalyticsRange => {
  const n = Number(value);
  return (ANALYTICS_RANGES as readonly number[]).includes(n) ? (n as AnalyticsRange) : 28;
};

export async function recordPageView(
  userId: string,
  pageId: string,
  now = new Date(),
): Promise<boolean> {
  const key = `pv:${userId}:${pageId}`;
  if (localGet<boolean>(key)) return false;
  localSet(key, true, THROTTLE_MS);
  const day = dayKey(now);
  const source = `FROM pages p JOIN workspace w ON w.id = p.workspace_id WHERE p.id = ? AND ${ENABLED_SQL}`;
  await raw().batch([
    raw()
      .prepare(
        `INSERT INTO page_view_daily (page_id, day, workspace_id, views)
         SELECT p.id, ?, p.workspace_id, 1 ${source}
         ON CONFLICT (page_id, day) DO UPDATE SET views = views + 1`,
      )
      .bind(day, pageId),
    raw()
      .prepare(
        `INSERT OR IGNORE INTO page_viewer_daily (page_id, day, user_id, workspace_id)
         SELECT p.id, ?, ?, p.workspace_id ${source}`,
      )
      .bind(day, userId, pageId),
  ]);
  return true;
}

export async function purgeOldAnalytics(now = Date.now()): Promise<number> {
  const cutoff = dayKey(iso(now - ANALYTICS_RETENTION_DAYS * DAY));
  const results = await raw().batch([
    raw().prepare("DELETE FROM page_view_daily WHERE day < ?").bind(cutoff),
    raw().prepare("DELETE FROM page_viewer_daily WHERE day < ?").bind(cutoff),
  ]);
  return results.reduce((n, r) => n + Number(r.meta?.changes ?? 0), 0);
}

export function zeroFilledDays(range: number, now = new Date()): string[] {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: range }, (_, i) => dayKey(iso(today - (range - 1 - i) * DAY)));
}

export async function loadPageAnalytics(
  pageId: string,
  workspaceId: string,
  range: AnalyticsRange,
  now = new Date(),
): Promise<PageAnalytics | null> {
  const days = zeroFilledDays(range, now);
  const since = days[0]!;
  const sinceIso = `${since}T00:00:00.000Z`;
  const [views, viewers, edits, editors, page] = await Promise.all([
    all<{ day: string; views: number }>(
      "SELECT day, views FROM page_view_daily WHERE page_id = ? AND workspace_id = ? AND day >= ?",
      [pageId, workspaceId, since],
    ),
    all<{ n: number }>(
      "SELECT COUNT(DISTINCT user_id) AS n FROM page_viewer_daily WHERE page_id = ? AND workspace_id = ? AND day >= ?",
      [pageId, workspaceId, since],
    ),
    all<{ day: string; n: number }>(
      `SELECT day, SUM(n) AS n FROM (
         SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n FROM activity
         WHERE page_id = ? AND workspace_id = ? AND created_at >= ? AND kind NOT LIKE 'comment.%'
         GROUP BY day
         UNION ALL
         SELECT substr(v.created_at, 1, 10) AS day, COUNT(*) AS n FROM page_versions v
         JOIN pages p ON p.id = v.page_id AND p.workspace_id = ?
         WHERE v.page_id = ? AND v.created_at >= ? AND v.reason = 'interval'
         GROUP BY day
       ) GROUP BY day`,
      [pageId, workspaceId, sinceIso, workspaceId, pageId, sinceIso],
    ),
    all<{
      actor_id: string;
      last_at: string;
      n: number;
      global_name: string | null;
      username: string | null;
      avatar_url: string | null;
    }>(
      `SELECT e.actor_id, MAX(e.created_at) AS last_at, COUNT(*) AS n, u.global_name, u.username, u.avatar_url
       FROM (
         SELECT actor_id, created_at FROM activity
         WHERE page_id = ? AND workspace_id = ? AND actor_id IS NOT NULL AND kind NOT LIKE 'comment.%'
         UNION ALL
         SELECT v.created_by AS actor_id, v.created_at FROM page_versions v
         JOIN pages p ON p.id = v.page_id AND p.workspace_id = ?
         WHERE v.page_id = ? AND v.created_by IS NOT NULL AND v.reason = 'interval'
       ) e LEFT JOIN users u ON u.id = e.actor_id
       GROUP BY e.actor_id ORDER BY last_at DESC LIMIT ${EDITORS_LIMIT}`,
      [pageId, workspaceId, workspaceId, pageId],
    ),
    all<{
      created_by: string | null;
      created_at: string;
      global_name: string | null;
      username: string | null;
      avatar_url: string | null;
    }>(
      `SELECT p.created_by, p.created_at, u.global_name, u.username, u.avatar_url
       FROM pages p LEFT JOIN users u ON u.id = p.created_by
       WHERE p.id = ? AND p.workspace_id = ?`,
      [pageId, workspaceId],
    ),
  ]);
  const row = page[0];
  if (!row) return null;
  const viewsByDay = new Map(views.map((r) => [r.day, Number(r.views)]));
  const editsByDay = new Map(edits.map((r) => [r.day, Number(r.n)]));
  const daily = days.map((day) => ({
    day,
    views: viewsByDay.get(day) ?? 0,
    edits: editsByDay.get(day) ?? 0,
  }));
  return {
    enabled: true,
    range,
    totals: {
      views: daily.reduce((n, d) => n + d.views, 0),
      uniqueViewers: Number(viewers[0]?.n ?? 0),
      edits: daily.reduce((n, d) => n + d.edits, 0),
    },
    daily,
    creator: row.created_by
      ? {
          userId: row.created_by,
          name: row.global_name || row.username || "Unknown",
          avatarUrl: row.avatar_url,
          createdAt: row.created_at,
        }
      : null,
    createdAt: row.created_at,
    editors: editors.map((e) => ({
      userId: e.actor_id,
      name: e.global_name || e.username || "Unknown",
      avatarUrl: e.avatar_url,
      lastEditedAt: e.last_at,
      edits: Number(e.n),
    })),
  };
}
