import { payloadSnippet } from "@/lib/inbox";
import { pageTitle } from "@/lib/page-title";
import { DAY } from "@/lib/time";
import {
  FRECENCY_WINDOW_DAYS,
  type NeedsGroup,
  OVERDUE_DAYS,
  dueState,
  rankJumpBackIn,
  utcDay,
} from "@/ui/app/home/rank";
import { inboxHref } from "@/ui/app/inbox-target";
import type { SessionUser } from "../../auth/session";
import { resolvePagePermissions } from "../../permissions/resolve";
import { all } from "../client";
import { chunked, placeholders } from "../in-list";
import { NOT_MAIL_SQL } from "./not-mail";

/**
 * Home's reads. Every query is scoped to the workspace, and every page it returns has been
 * through the viewer's permission check (`resolvePagePermissions`, the same cached resolver
 * `onlyVisible` uses), so Home never shows a title the viewer could not open.
 */

const JUMP_POOL = 60;

export type JumpPage = {
  id: string;
  title: string | null;
  first_line: string | null;
  icon_json: string | null;
  cover_json: string | null;
  kind: string;
  visited_at: string;
  last_edited_at: string | null;
  last_edited_by: string | null;
  editor_name: string | null;
  days: string[];
  weekdayHabit: number;
};

/**
 * "Jump back in": the 60 pages this person visited most recently in this workspace (the
 * `page_visits_recent_idx` range), each with its visit days in the last 30 from
 * `page_viewer_daily` (a primary-key range per page: page_id, day, then user_id), ranked by
 * `rankJumpBackIn`. One statement.
 */
export async function jumpBackIn(
  user: SessionUser,
  workspaceId: string,
  now: Date,
  limit = 12,
): Promise<JumpPage[]> {
  const since = utcDay(now.getTime() - (FRECENCY_WINDOW_DAYS - 1) * DAY);
  const rows = await all<Omit<JumpPage, "days" | "weekdayHabit"> & { days: string | null }>(
    `SELECT p.id, p.title, p.first_line, p.icon_json, p.cover_json, p.kind, v.visited_at,
            p.last_edited_at, p.last_edited_by, COALESCE(u.global_name, u.username) AS editor_name,
            (SELECT group_concat(d.day) FROM page_viewer_daily d
              WHERE d.page_id = p.id AND d.day >= ? AND d.user_id = v.user_id) AS days
     FROM page_visits v JOIN pages p ON p.id = v.page_id
     LEFT JOIN users u ON u.id = p.last_edited_by
     WHERE v.user_id = ? AND p.workspace_id = ? AND p.archived = 0 AND ${NOT_MAIL_SQL("p")}
     ORDER BY v.visited_at DESC LIMIT ?`,
    [since, user.id, workspaceId, JUMP_POOL],
  );
  if (!rows.length) return [];
  const levels = await resolvePagePermissions(
    user,
    rows.map((r) => r.id),
  );
  const visible = rows
    .filter((r) => (levels.get(r.id) ?? "none") !== "none")
    .map((r) => ({ ...r, days: r.days ? r.days.split(",") : [] }));
  return rankJumpBackIn(visible, now, limit);
}

// ---------------------------------------------------------------------------------------------
// Needs you

export type NeedsItem = {
  key: string;
  group: NeedsGroup;
  pageId: string | null;
  /** What to call the page (`pageTitle`): its title, else its first line, else "Untitled". */
  title: string;
  /** True when `title` is not one the person typed: show it muted. */
  titleFallback?: boolean;
  icon_json: string | null;
  kind: string | null;
  href: string;
  /** When it happened (or is due), for ordering within its group. */
  at: string;
  /** Who did it, newest first, deduplicated. */
  actors: string[];
  snippet: string | null;
  /** Unread notifications this row stands for; "Mark read" and opening it read them all. */
  notificationIds: string[];
  /** The notification kind (mention, comment_reply…), for the line under the title. */
  notificationKind: string | null;
  request?: { id: string; name: string; guest: boolean };
  due?: { state: "today" | "overdue"; date: string; propertyName: string; database: string | null };
  /** An inline reminder still to come today. */
  remindAt?: string;
};

/** How long an answered-in-Inbox-but-still-pending request keeps showing after it was read. */
const READ_REQUEST_DAYS = 7;
const NOTIFICATION_SCAN = 100;
const DUE_SCAN = 100;
const DONE_WORDS = ["done", "complete", "completed", "finished"];

const NOTE_SELECT = `SELECT n.id, n.kind, n.page_id, n.actor_id, n.payload_json, n.read_at, n.created_at,
         p.title, p.first_line, p.icon_json, p.kind AS page_kind, p.archived,
         COALESCE(u.global_name, u.username) AS actor_name
  FROM notifications n
  LEFT JOIN pages p ON p.id = n.page_id AND p.workspace_id = n.workspace_id
  LEFT JOIN users u ON u.id = n.actor_id
  WHERE n.user_id = ? AND n.workspace_id = ?`;

type NotificationRow = {
  id: string;
  kind: string;
  page_id: string | null;
  actor_id: string | null;
  payload_json: string | null;
  read_at: string | null;
  created_at: string;
  title: string | null;
  first_line: string | null;
  icon_json: string | null;
  page_kind: string | null;
  archived: number | null;
  actor_name: string | null;
};

type DueRow = {
  id: string;
  title: string | null;
  first_line: string | null;
  icon_json: string | null;
  value_date: string;
  value_date_end: string | null;
  property_name: string;
  database_title: string | null;
};

type ReminderRow = {
  page_id: string;
  remind_at: string;
  title: string | null;
  first_line: string | null;
  icon_json: string | null;
};

const titleOf = (row: { title: string | null; first_line: string | null }) => {
  const shown = pageTitle(row.title, row.first_line);
  return { title: shown.text, titleFallback: shown.fallback };
};

const parsePayload = (value: unknown): Record<string, unknown> => {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/**
 * Everything waiting on this person, before `selectNeedsYou` trims it to fit:
 * - "access": a pending request for a page they hold Full access on (its newest notification,
 *   unread or read in the last 7 days), or an unread request to join a teamspace from someone
 *   not in it yet;
 * - "due": a database row with them in a person property and a date ending today or in the
 *   last 14 days, unless its status is in the Complete group or a "Done" checkbox is ticked;
 * - "mention": unread mentions and comment replies, one row per page;
 * - "reminder": unread reminders, and their own inline reminders still to come today.
 * Other notification kinds (including ones added later) stay in Inbox only.
 */
export async function needsYou(
  user: SessionUser,
  workspaceId: string,
  opts: { now: Date; today: string; zone: string; dayEnd: string; inboxHref: string; home: string },
): Promise<NeedsItem[]> {
  const { now, today, zone } = opts;
  const readSince = new Date(now.getTime() - READ_REQUEST_DAYS * DAY).toISOString();
  // All-day dates are UTC midnight and timed ones are instants: a day either side of the
  // window covers every zone; `dueState` then decides in the viewer's day.
  const dueFrom = `${utcDay(Date.parse(`${today}T00:00:00Z`) - (OVERDUE_DAYS + 1) * DAY)}T00:00:00.000Z`;
  const dueTo = `${utcDay(Date.parse(`${today}T00:00:00Z`) + 2 * DAY)}T00:00:00.000Z`;

  const [notes, dueRows, reminders] = await Promise.all([
    // notifications_user_ws_idx (user_id, workspace_id, read_at, created_at), twice: the newest
    // unread, and requests read in the last week. Each half is an index range, never a scan
    // of everything this person was ever sent.
    all<NotificationRow>(
      `SELECT * FROM (${NOTE_SELECT} AND n.read_at IS NULL ORDER BY n.created_at DESC LIMIT ?)
       UNION ALL
       SELECT * FROM (${NOTE_SELECT} AND n.read_at >= ? AND n.kind = 'access_request'
                      ORDER BY n.read_at DESC LIMIT 20)`,
      [user.id, workspaceId, NOTIFICATION_SCAN, user.id, workspaceId, readSince],
    ).then((rows) => rows.sort((x, y) => y.created_at.localeCompare(x.created_at))),
    // pv_prop_date_idx range per date property; the person and done checks are per row.
    all<DueRow>(
      `SELECT p.id, p.title, p.first_line, p.icon_json, pv.value_date, pv.value_date_end,
              pr.name AS property_name, d.title AS database_title
       FROM properties pr
       JOIN property_values pv ON pv.property_id = pr.id
       JOIN pages p ON p.id = pv.page_id
       LEFT JOIN pages d ON d.id = p.database_id
       WHERE pr.type = 'date' AND pr.deleted_at IS NULL
         AND pv.value_date >= ? AND pv.value_date < ?
         AND p.workspace_id = ? AND p.archived = 0 AND p.database_id IS NOT NULL
         AND (p.properties_cache_json IS NULL
              OR json_extract(p.properties_cache_json, '$.__is_template') IS NOT 1)
         AND EXISTS (
           SELECT 1 FROM property_values a
           JOIN properties ap ON ap.id = a.property_id AND ap.type = 'person' AND ap.deleted_at IS NULL
           WHERE a.page_id = p.id AND a.value_json LIKE ?)
         AND NOT EXISTS (
           SELECT 1 FROM property_values s
           JOIN properties sp ON sp.id = s.property_id AND sp.type = 'status'
           JOIN select_options so ON so.id = json_extract(s.value_json, '$') AND so."group" = 'complete'
           WHERE s.page_id = p.id)
         AND NOT EXISTS (
           SELECT 1 FROM property_values c
           JOIN properties cp ON cp.id = c.property_id AND cp.type = 'checkbox'
             AND lower(trim(cp.name)) IN (${placeholders(DONE_WORDS)})
           WHERE c.page_id = p.id AND c.value_json = 'true')
       ORDER BY pv.value_date, p.id LIMIT ?`,
      [dueFrom, dueTo, workspaceId, `%"${user.id}"%`, ...DONE_WORDS, DUE_SCAN],
    ),
    // page_reminders_ws_idx, then this person's rows still to come today.
    all<ReminderRow>(
      `SELECT r.page_id, r.remind_at, p.title, p.first_line, p.icon_json
       FROM page_reminders r JOIN pages p ON p.id = r.page_id AND p.workspace_id = r.workspace_id
       WHERE r.workspace_id = ? AND r.user_id = ? AND r.sent_at IS NULL
         AND r.remind_at >= ? AND r.remind_at < ? AND p.archived = 0
       ORDER BY r.remind_at LIMIT 20`,
      [workspaceId, user.id, now.toISOString(), opts.dayEnd],
    ),
  ]);

  const requestIds = new Map<string, string>();
  const joinAsks: NotificationRow[] = [];
  for (const n of notes) {
    if (n.kind !== "access_request") continue;
    const payload = parsePayload(n.payload_json);
    if (n.page_id && typeof payload.requestId === "string") requestIds.set(n.id, payload.requestId);
    else if (!n.page_id && !n.read_at && n.actor_id && typeof payload.teamspaceId === "string")
      joinAsks.push(n);
  }

  const pageIds = [
    ...new Set([
      ...notes.map((n) => n.page_id).filter((id): id is string => !!id),
      ...dueRows.map((r) => r.id),
      ...reminders.map((r) => r.page_id),
    ]),
  ];
  const [levels, requests, joined] = await Promise.all([
    pageIds.length ? resolvePagePermissions(user, pageIds) : new Map<string, string>(),
    pendingRequests([...new Set(requestIds.values())]),
    joinAsks.length ? joinState(joinAsks) : { answered: new Set<string>(), names: new Map() },
  ]);
  const canSee = (id: string | null) => !!id && (levels.get(id) ?? "none") !== "none";

  const items: NeedsItem[] = [];
  const byKey = new Map<string, NeedsItem>();
  const add = (item: NeedsItem) => {
    const existing = byKey.get(item.key);
    if (!existing) {
      byKey.set(item.key, item);
      items.push(item);
      return;
    }
    // Rows come newest first, so the first one sets the link, the time and the snippet.
    existing.notificationIds.push(...item.notificationIds);
    for (const name of item.actors) if (!existing.actors.includes(name)) existing.actors.push(name);
  };

  const answered = new Set<string>();
  for (const n of notes) {
    const shown = pageTitle(n.title, n.first_line);
    const base = {
      pageId: n.page_id,
      title: shown.text,
      titleFallback: shown.fallback,
      icon_json: n.icon_json,
      kind: n.page_kind,
      at: n.created_at,
      actors: n.actor_name ? [n.actor_name] : [],
      snippet: null,
      notificationIds: n.read_at ? [] : [n.id],
      notificationKind: n.kind,
    };
    if (n.kind === "access_request") {
      if (n.page_id) {
        const requestId = requestIds.get(n.id);
        const request = requestId ? requests.get(requestId) : undefined;
        // Newest notification per request only; still pending; still theirs to answer.
        if (!requestId || !request || answered.has(requestId)) continue;
        answered.add(requestId);
        if (request.status !== "pending" || n.archived || levels.get(n.page_id) !== "full")
          continue;
        add({
          ...base,
          key: `access:${requestId}`,
          group: "access",
          href: `/${n.page_id}`,
          snippet: request.message,
          request: { id: requestId, name: n.actor_name ?? "Someone", guest: request.guest },
        });
      } else {
        const teamspaceId = parsePayload(n.payload_json).teamspaceId as string;
        const name = joined.names.get(teamspaceId);
        if (!name || joined.answered.has(`${teamspaceId}:${n.actor_id}`)) continue;
        add({
          ...base,
          key: `join:${teamspaceId}:${n.actor_id}`,
          group: "access",
          title: name,
          titleFallback: false,
          kind: "teamspace",
          href: opts.inboxHref,
        });
      }
      continue;
    }
    if (n.read_at || !canSee(n.page_id) || n.archived) continue;
    if (n.kind === "mention" || n.kind === "comment_reply")
      add({
        ...base,
        key: `mention:${n.page_id}`,
        group: "mention",
        href: inboxHref({ page_id: n.page_id, payload_json: n.payload_json }, opts.home),
        snippet: payloadSnippet(n.payload_json),
      });
    else if (n.kind === "date_reminder")
      add({
        ...base,
        key: `reminder:${n.page_id}`,
        group: "reminder",
        href: `/${n.page_id}`,
        actors: [],
      });
  }

  const due: NeedsItem[] = [];
  for (const r of dueRows) {
    if (!canSee(r.id) || byKey.has(`due:${r.id}`)) continue;
    const state = dueState(r.value_date, r.value_date_end, today, zone);
    if (!state) continue;
    const item: NeedsItem = {
      key: `due:${r.id}`,
      group: "due",
      pageId: r.id,
      ...titleOf(r),
      icon_json: r.icon_json,
      kind: "page",
      href: `/${r.id}`,
      at: r.value_date_end ?? r.value_date,
      actors: [],
      snippet: null,
      notificationIds: [],
      notificationKind: null,
      due: {
        state,
        date: r.value_date_end ?? r.value_date,
        propertyName: r.property_name,
        database: r.database_title,
      },
    };
    byKey.set(item.key, item);
    due.push(item);
  }
  // Due today first (earliest first), then overdue, most recently missed first.
  due.sort((a, b) =>
    a.due!.state !== b.due!.state
      ? a.due!.state === "today"
        ? -1
        : 1
      : a.due!.state === "today"
        ? a.at.localeCompare(b.at)
        : b.at.localeCompare(a.at),
  );
  items.push(...due);

  for (const r of reminders) {
    if (!canSee(r.page_id)) continue;
    add({
      key: `reminder:${r.page_id}`,
      group: "reminder",
      pageId: r.page_id,
      ...titleOf(r),
      icon_json: r.icon_json,
      kind: "page",
      href: `/${r.page_id}`,
      at: r.remind_at,
      actors: [],
      snippet: null,
      notificationIds: [],
      notificationKind: null,
      remindAt: r.remind_at,
    });
  }
  return items;
}

async function pendingRequests(
  ids: string[],
): Promise<Map<string, { status: string; message: string | null; guest: boolean }>> {
  const out = new Map<string, { status: string; message: string | null; guest: boolean }>();
  for (const slice of chunked(ids))
    for (const row of await all<{
      id: string;
      status: string;
      message: string | null;
      member_role: string | null;
    }>(
      `SELECT a.id, a.status, a.message, m.role AS member_role FROM access_requests a
       JOIN pages p ON p.id = a.page_id
       LEFT JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.user_id = a.user_id
       WHERE a.id IN (${placeholders(slice)})`,
      slice,
    ))
      out.set(row.id, {
        status: row.status,
        message: row.message,
        guest: row.member_role === "guest",
      });
  return out;
}

/** For join requests: who is in each teamspace now, and the names of the live ones. */
async function joinState(
  rows: NotificationRow[],
): Promise<{ answered: Set<string>; names: Map<string, string> }> {
  const ids = [...new Set(rows.map((r) => parsePayload(r.payload_json).teamspaceId as string))];
  const answered = new Set<string>();
  const names = new Map<string, string>();
  for (const slice of chunked(ids)) {
    const [members, live] = await Promise.all([
      all<{ teamspace_id: string; user_id: string }>(
        `SELECT teamspace_id, user_id FROM teamspace_members WHERE teamspace_id IN (${placeholders(slice)})`,
        slice,
      ),
      all<{ id: string; name: string }>(
        `SELECT id, name FROM teamspaces WHERE archived = 0 AND id IN (${placeholders(slice)})`,
        slice,
      ),
    ]);
    for (const m of members) answered.add(`${m.teamspace_id}:${m.user_id}`);
    for (const t of live) names.set(t.id, t.name);
  }
  return { answered, names };
}
