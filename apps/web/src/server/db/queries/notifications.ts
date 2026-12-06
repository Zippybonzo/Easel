import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { desc, eq } from "drizzle-orm";
import type { SessionUser } from "../../auth/session";
import {
  listPlatformNotifications,
  markPlatformRead,
  markPlatformUnread,
  mergeInbox,
  platformUnreadCount,
} from "../../notifications/platform";
import { resolvePagePermissions } from "../../permissions/resolve";
import { activeMemberIds } from "../../tenancy/workspaces";
import { all, db, first, run } from "../client";
import { chunked, placeholders } from "../in-list";
import { type NotificationKind, notificationPrefs, notifications } from "../schema";

export const defaultPrefs = () => ({
  inApp: {
    mention: true,
    comment_reply: true,
    assigned: true,
    page_shared: true,
    access_request: true,
    access_granted: true,
    form_submission: true,
    date_reminder: true,
    teamspace_invite: true,
    export_ready: true,
  },
  discordDm: {
    mention: false,
    comment_reply: false,
    assigned: false,
    page_shared: false,
    access_request: false,
    access_granted: false,
    form_submission: false,
    date_reminder: false,
    teamspace_invite: false,
    export_ready: false,
  },
  discordDmEnabled: false,
  digest: "off" as "off" | "daily" | "weekly",
  digestHour: 9,
});

export type Prefs = {
  inApp: Record<string, boolean>;
  discordDm: Record<string, boolean>;
  discordDmEnabled: boolean;
  discordUserId?: string;
  digest: "off" | "daily" | "weekly";
  digestHour: number;
  timezone?: string;
  lastDigestAt?: string;
  /** Do not disturb until this time (ISO). */
  dndUntil?: string | null;
};

/** Is this person on do not disturb right now? */
export const inDnd = (prefs: Pick<Prefs, "dndUntil">, now = Date.now()): boolean =>
  !!prefs.dndUntil && Date.parse(prefs.dndUntil) > now;

export function normalizePrefs(stored: unknown): Prefs {
  const base = defaultPrefs();
  const value = (stored && typeof stored === "object" ? stored : {}) as Partial<Prefs>;
  const hour = value.digestHour;
  return {
    ...value,
    inApp: { ...base.inApp, ...value.inApp },
    discordDm: { ...base.discordDm, ...value.discordDm },
    discordDmEnabled: value.discordDmEnabled === true,
    digest: value.digest === "daily" || value.digest === "weekly" ? value.digest : "off",
    digestHour:
      typeof hour === "number" && Number.isInteger(hour) && hour >= 0 && hour <= 23
        ? hour
        : base.digestHour,
  };
}

export const dmAllowed = (prefs: Prefs, kind: string): boolean =>
  prefs.discordDmEnabled === true && prefs.discordDm[kind] === true && !inDnd(prefs);

export async function getPrefs(userId: string): Promise<Prefs> {
  const row = await db().query.notificationPrefs.findFirst({
    where: eq(notificationPrefs.userId, userId),
  });
  return normalizePrefs(row?.prefsJson);
}

export async function setPrefs(userId: string, prefs: any): Promise<void> {
  const now = nowIso();
  await db()
    .insert(notificationPrefs)
    .values({ userId, prefsJson: prefs, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: notificationPrefs.userId,
      set: { prefsJson: prefs, updatedAt: now },
    });
}

/** Notifications whose point is that the person may not be able to open the page yet. */
const NOTIFY_WITHOUT_ACCESS = new Set<string>(["teamspace_invite"]);

export async function createNotification(input: {
  userId: string;
  kind: NotificationKind | string;
  payload: Record<string, unknown>;
  workspaceId?: string | null;
  pageId?: string | null;
  actorId?: string | null;
}): Promise<string | null> {
  const workspaceId =
    input.workspaceId ??
    (input.pageId
      ? ((
          await first<{ workspace_id: string | null }>(
            "SELECT workspace_id FROM pages WHERE id = ?",
            [input.pageId],
          )
        )?.workspace_id ?? null)
      : null);
  if (!workspaceId) return null;
  if (!(await activeMemberIds(workspaceId, [input.userId])).has(input.userId)) return null;
  // Never tell someone about a page they can't open (a private page's form responses, a comment
  // reply after their share was removed): the title, snippet and existence stay with those who can.
  if (input.pageId && !NOTIFY_WITHOUT_ACCESS.has(input.kind)) {
    const level =
      (await resolvePagePermissions({ id: input.userId } as SessionUser, [input.pageId])).get(
        input.pageId,
      ) ?? "none";
    if (level === "none") return null;
    // A request for a page is only for someone who can approve it.
    if (input.kind === "access_request" && level !== "full") return null;
  }
  const prefs = await getPrefs(input.userId);
  if (prefs.inApp?.[input.kind] === false) return null;
  const id = newId();
  await db()
    .insert(notifications)
    .values({
      id,
      userId: input.userId,
      workspaceId,
      kind: input.kind as NotificationKind,
      payloadJson: input.payload,
      pageId: input.pageId ?? null,
      actorId: input.actorId ?? null,
      createdAt: nowIso(),
    });
  return id;
}

/** What a notification quotes from a page (comment or mention text, form and page titles). */
const PAGE_TEXT_KEYS = ["snippet", "title", "message"];

function withoutPageText(stored: unknown): unknown {
  const parse = typeof stored === "string";
  try {
    const payload = parse ? JSON.parse(stored) : stored;
    if (!payload || typeof payload !== "object") return stored;
    const rest = { ...(payload as Record<string, unknown>) };
    for (const key of PAGE_TEXT_KEYS) delete rest[key];
    return parse ? JSON.stringify(rest) : rest;
  } catch {
    return parse ? "{}" : stored;
  }
}

/** The Inbox: this workspace's notifications and platform ones (workspace requests), newest first. */
export async function listNotifications(
  userId: string,
  workspaceId: string,
  unreadOnly = false,
  limit = 50,
) {
  const [rows, platform] = await Promise.all([
    listWorkspaceNotifications(userId, workspaceId, unreadOnly, limit),
    listPlatformNotifications(userId, { unreadOnly, limit }),
  ]);
  return mergeInbox<any>(rows, platform, limit);
}

async function listWorkspaceNotifications(
  userId: string,
  workspaceId: string,
  unreadOnly: boolean,
  limit: number,
) {
  const rows = await all<any>(
    `SELECT n.*, p.title AS page_title, p.icon_json AS page_icon,
            u.username, u.global_name, u.avatar_url
     FROM notifications n LEFT JOIN pages p ON p.id = n.page_id AND p.workspace_id = n.workspace_id
     LEFT JOIN users u ON u.id = n.actor_id
     WHERE n.user_id = ? AND n.workspace_id = ? ${unreadOnly ? "AND n.read_at IS NULL" : ""}
     ORDER BY n.created_at DESC LIMIT ?`,
    [userId, workspaceId, limit],
  );
  const pageIds = [...new Set(rows.map((r) => r.page_id).filter((id): id is string => !!id))];
  const joins = await joinRequestsFor(
    rows.filter((r) => r.kind === "access_request" && !r.page_id && r.actor_id),
  );
  if (!pageIds.length) return joins.size ? rows.map((r) => withJoin(r, joins.get(r.id))) : rows;
  const levels = await resolvePagePermissions({ id: userId } as SessionUser, pageIds);
  const requests = await accessRequestsFor(
    userId,
    rows.filter((r) => r.kind === "access_request" && levels.get(r.page_id) === "full"),
  );
  return rows.map((r) => {
    if (r.page_id && (levels.get(r.page_id) ?? "none") === "none")
      return {
        ...r,
        page_title: null,
        page_icon: null,
        payload_json: withoutPageText(r.payload_json),
      };
    const request = r.kind === "access_request" ? requests.get(r.id) : undefined;
    return request ? { ...r, access_request: request } : withJoin(r, joins.get(r.id));
  });
}

/** A request to join a closed teamspace, as it is now: whether they are in it yet. */
export type InboxJoinRequest = {
  teamspaceId: string;
  role: "editor" | "commenter" | "viewer";
  member: boolean;
};

const withJoin = (row: any, join: InboxJoinRequest | undefined) =>
  join ? { ...row, join_request: join } : row;

async function joinRequestsFor(rows: any[]): Promise<Map<string, InboxJoinRequest>> {
  const out = new Map<string, InboxJoinRequest>();
  const asked = new Map<string, { teamspaceId: string; userId: string }>();
  for (const r of rows) {
    const teamspaceId = parsePayload(r.payload_json).teamspaceId;
    if (typeof teamspaceId === "string") asked.set(r.id, { teamspaceId, userId: r.actor_id });
  }
  const ids = [...new Set([...asked.values()].map((a) => a.teamspaceId))];
  if (!ids.length) return out;
  const teamspaces = new Map<string, InboxJoinRequest["role"]>();
  const members = new Set<string>();
  for (const slice of chunked(ids)) {
    for (const t of await all<{ id: string; default_role: InboxJoinRequest["role"] }>(
      `SELECT id, default_role FROM teamspaces WHERE archived = 0 AND id IN (${placeholders(slice)})`,
      slice,
    ))
      teamspaces.set(t.id, t.default_role);
    for (const m of await all<{ teamspace_id: string; user_id: string }>(
      `SELECT teamspace_id, user_id FROM teamspace_members WHERE teamspace_id IN (${placeholders(slice)})`,
      slice,
    ))
      members.add(`${m.teamspace_id}:${m.user_id}`);
  }
  for (const [id, { teamspaceId, userId }] of asked) {
    const role = teamspaces.get(teamspaceId);
    if (role) out.set(id, { teamspaceId, role, member: members.has(`${teamspaceId}:${userId}`) });
  }
  return out;
}

/** What an approver's inbox shows about a request: as it is now, not as it was asked. */
export type InboxAccessRequest = {
  id: string;
  status: "pending" | "granted" | "denied";
  message: string | null;
  guest: boolean;
};

async function accessRequestsFor(
  userId: string,
  rows: any[],
): Promise<Map<string, InboxAccessRequest>> {
  const out = new Map<string, InboxAccessRequest>();
  const byNotification = new Map<string, string>();
  for (const r of rows) {
    const payload = parsePayload(r.payload_json);
    if (typeof payload.requestId === "string") byNotification.set(r.id, payload.requestId);
  }
  const ids = [...new Set(byNotification.values())];
  const found = new Map<string, InboxAccessRequest>();
  for (const slice of chunked(ids))
    for (const row of await all<{
      id: string;
      status: InboxAccessRequest["status"];
      message: string | null;
      member_role: string | null;
    }>(
      `SELECT a.id, a.status, a.message, m.role AS member_role FROM access_requests a
       JOIN pages p ON p.id = a.page_id
       LEFT JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.user_id = a.user_id
       WHERE a.id IN (${placeholders(slice)})`,
      slice,
    ))
      found.set(row.id, {
        id: row.id,
        status: row.status,
        message: row.message,
        guest: row.member_role === "guest",
      });
  // Asking again reopens the same request and adds a new notification. Only the newest one
  // for a request carries its state (and the Approve / Deny buttons); an older item, read or
  // not, stays what it was: a record that they asked.
  const newest = new Map<string, string>();
  for (const slice of chunked(ids))
    for (const row of await all<{ id: string; rid: string }>(
      `SELECT id, json_extract(payload_json, '$.requestId') AS rid FROM notifications
       WHERE user_id = ? AND kind = 'access_request'
         AND json_extract(payload_json, '$.requestId') IN (${placeholders(slice)})
       ORDER BY created_at, id`,
      [userId, ...slice],
    ))
      newest.set(row.rid, row.id);
  for (const [notificationId, requestId] of byNotification) {
    const request = found.get(requestId);
    if (request && newest.get(requestId) === notificationId) out.set(notificationId, request);
  }
  return out;
}

function parsePayload(stored: unknown): Record<string, unknown> {
  try {
    const value = typeof stored === "string" ? JSON.parse(stored) : stored;
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function unreadCount(userId: string, workspaceId: string): Promise<number> {
  const rows = await all<{ n: number }>(
    "SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND workspace_id = ? AND read_at IS NULL",
    [userId, workspaceId],
  );
  return (rows[0]?.n ?? 0) + (await platformUnreadCount(userId));
}

/** With no `ids`, marks everything unread and returns the ids it changed (for Undo). */
export async function markRead(
  userId: string,
  workspaceId: string,
  ids?: string[],
): Promise<string[]> {
  const now = nowIso();
  if (ids) {
    for (const slice of chunked([...new Set(ids)]))
      await run(
        `UPDATE notifications SET read_at = ?
         WHERE user_id = ? AND workspace_id = ? AND read_at IS NULL AND id IN (${placeholders(slice)})`,
        [now, userId, workspaceId, ...slice],
      );
    await markPlatformRead(userId, ids);
    return [];
  }
  // Only what was unread at this moment, so a notification arriving meanwhile stays unread
  // and Undo can restore exactly these.
  const unread = (
    await all<{ id: string }>(
      "SELECT id FROM notifications WHERE user_id = ? AND workspace_id = ? AND read_at IS NULL",
      [userId, workspaceId],
    )
  ).map((r) => r.id);
  for (const slice of chunked(unread))
    await run(
      `UPDATE notifications SET read_at = ?
       WHERE user_id = ? AND workspace_id = ? AND read_at IS NULL AND id IN (${placeholders(slice)})`,
      [now, userId, workspaceId, ...slice],
    );
  return [...unread, ...(await markPlatformRead(userId))];
}

export async function markUnread(
  userId: string,
  workspaceId: string,
  ids: string[],
): Promise<void> {
  for (const slice of chunked([...new Set(ids)]))
    await run(
      `UPDATE notifications SET read_at = NULL
       WHERE user_id = ? AND workspace_id = ? AND read_at IS NOT NULL AND id IN (${placeholders(slice)})`,
      [userId, workspaceId, ...slice],
    );
  await markPlatformUnread(userId, ids);
}

export { notifications, desc };
