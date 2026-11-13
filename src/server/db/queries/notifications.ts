import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { desc, eq } from "drizzle-orm";
import type { SessionUser } from "../../auth/session";
import { filterVisiblePageIds } from "../../permissions/resolve";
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
};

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
  prefs.discordDmEnabled === true && prefs.discordDm[kind] === true;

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
const NOTIFY_WITHOUT_ACCESS = new Set<string>(["access_request", "teamspace_invite"]);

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
    const visible = await filterVisiblePageIds({ id: input.userId } as SessionUser, [input.pageId]);
    if (!visible.has(input.pageId)) return null;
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

export async function listNotifications(
  userId: string,
  workspaceId: string,
  unreadOnly = false,
  limit = 50,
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
  if (!pageIds.length) return rows;
  const visible = await filterVisiblePageIds({ id: userId } as SessionUser, pageIds);
  return rows.map((r) =>
    r.page_id && !visible.has(r.page_id)
      ? { ...r, page_title: null, page_icon: null, payload_json: withoutPageText(r.payload_json) }
      : r,
  );
}

export async function unreadCount(userId: string, workspaceId: string): Promise<number> {
  const rows = await all<{ n: number }>(
    "SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND workspace_id = ? AND read_at IS NULL",
    [userId, workspaceId],
  );
  return rows[0]?.n ?? 0;
}

export async function markRead(userId: string, workspaceId: string, ids?: string[]): Promise<void> {
  const now = nowIso();
  if (ids) {
    for (const slice of chunked([...new Set(ids)]))
      await run(
        `UPDATE notifications SET read_at = ?
         WHERE user_id = ? AND workspace_id = ? AND read_at IS NULL AND id IN (${placeholders(slice)})`,
        [now, userId, workspaceId, ...slice],
      );
    return;
  }
  await run(
    "UPDATE notifications SET read_at = ? WHERE user_id = ? AND workspace_id = ? AND read_at IS NULL",
    [now, userId, workspaceId],
  );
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
}

export { notifications, desc };
