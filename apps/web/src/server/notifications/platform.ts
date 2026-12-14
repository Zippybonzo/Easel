import { newId } from "@/lib/ids";
import { CHRISTMAS_ENDS_ISO } from "@/lib/themes";
import { nowIso } from "@/lib/time";
import { hasDiscordAccount, sendDiscordDm } from "../auth/discord";
import { env, waitUntil } from "../cf";
import { all, batch, db, first, run } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { getPrefs } from "../db/queries/notifications";
import { type PlatformNotificationKind, platformNotifications } from "../db/schema";

/**
 * Notifications about the platform itself: someone asked for a workspace (to every platform
 * admin), and the answer (to the person who asked). They are not tied to a workspace, so they
 * show in every workspace's Inbox and on /welcome for people who have no workspace yet.
 */

export const PLATFORM_KINDS: readonly PlatformNotificationKind[] = [
  "workspace_request",
  "workspace_approved",
  "workspace_declined",
  "theme_promo",
];

export type WorkspaceRequestPayload = {
  requestId: string;
  name: string;
  slug: string;
  guildName: string | null;
  message: string | null;
  requester: string | null;
};

export type WorkspaceApprovedPayload = {
  requestId: string;
  workspaceId: string;
  name: string;
  slug: string;
  automatic?: boolean;
};

export type WorkspaceDeclinedPayload = {
  requestId: string;
  name: string;
  slug: string;
  note: string;
};

/** The seasonal theme notice: points at the theme picker, and goes when the theme ends. */
export type ThemePromoPayload = { theme: "christmas"; title: string; body: string };

type Input =
  | { kind: "workspace_request"; payload: WorkspaceRequestPayload }
  | { kind: "workspace_approved"; payload: WorkspaceApprovedPayload }
  | { kind: "workspace_declined"; payload: WorkspaceDeclinedPayload }
  | { kind: "theme_promo"; payload: ThemePromoPayload };

/** Every platform admin's user id: the environment list (once they have signed in) and the table. */
export async function platformAdminUserIds(): Promise<string[]> {
  const envIds = (env().PLATFORM_ADMIN_DISCORD_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const out = new Set<string>();
  for (const slice of chunked(envIds))
    for (const row of await all<{ id: string }>(
      `SELECT id FROM users WHERE banned_at IS NULL AND discord_id IN (${placeholders(slice)})`,
      slice,
    ))
      out.add(row.id);
  for (const row of await all<{ id: string }>(
    `SELECT a.user_id AS id FROM platform_admins a JOIN users u ON u.id = a.user_id
     WHERE a.revoked_at IS NULL AND u.banned_at IS NULL`,
  ))
    out.add(row.id);
  return [...out];
}

/** Adds one notification per person, skipping anyone who turned the kind off. Returns the ids. */
export async function notifyPlatform(
  userIds: string[],
  input: Input & { actorId?: string | null },
): Promise<string[]> {
  const now = nowIso();
  const values: (typeof platformNotifications.$inferInsert)[] = [];
  for (const userId of [...new Set(userIds)]) {
    const prefs = await getPrefs(userId);
    if (prefs.inApp?.[input.kind] === false) continue;
    values.push({
      id: newId(),
      userId,
      kind: input.kind,
      payloadJson: input.payload,
      actorId: input.actorId ?? null,
      createdAt: now,
    });
  }
  if (values.length)
    await batch(values.map((value) => db().insert(platformNotifications).values(value)));
  return values.map((v) => v.id);
}

/**
 * The answer to a request also goes out as a Discord DM for people who turned Discord DMs on
 * in their notification settings (unless they turned this kind off). In-app is the main channel.
 */
export function dmRequester(userId: string, kind: PlatformNotificationKind, content: string) {
  waitUntil(
    (async () => {
      const user = await first<{ discord_id: string }>(
        "SELECT discord_id FROM users WHERE id = ?",
        [userId],
      );
      if (!user || !hasDiscordAccount(user.discord_id)) return;
      const prefs = await getPrefs(userId);
      if (!prefs.discordDmEnabled || prefs.discordDm?.[kind] === false) return;
      await sendDiscordDm(user.discord_id, content.slice(0, 2000));
    })().catch(() => {}),
  );
}

/** Once a request is answered or withdrawn, every admin's notice about it is read. */
export async function settleRequestNotifications(requestId: string): Promise<void> {
  await run(
    `UPDATE platform_notifications SET read_at = ?
     WHERE kind = 'workspace_request' AND read_at IS NULL
       AND json_extract(payload_json, '$.requestId') = ?`,
    [nowIso(), requestId],
  );
}

/** A workspace request as it is now, for the admin's notification. */
export type InboxWorkspaceRequest = {
  id: string;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  automatic: boolean;
  reviewerName: string | null;
  workspaceId: string | null;
  slug: string;
};

/** The workspace an approval is about, as it is now (it may have been renamed or suspended). */
export type InboxApprovedWorkspace = { slug: string; name: string; status: string };

export type PlatformInboxRow = {
  id: string;
  user_id: string;
  kind: PlatformNotificationKind;
  payload_json: string;
  page_id: null;
  page_title: null;
  page_icon: null;
  workspace_id: null;
  actor_id: string | null;
  read_at: string | null;
  created_at: string;
  username: string | null;
  global_name: string | null;
  avatar_url: string | null;
  platform: true;
  workspace_request?: InboxWorkspaceRequest;
  approved_workspace?: InboxApprovedWorkspace;
};

const parse = (value: string): Record<string, unknown> => {
  try {
    const out = JSON.parse(value);
    return out && typeof out === "object" ? out : {};
  } catch {
    return {};
  }
};

export async function listPlatformNotifications(
  userId: string,
  options: { unreadOnly?: boolean; limit?: number } = {},
): Promise<PlatformInboxRow[]> {
  const rows = await all<Omit<PlatformInboxRow, "page_id" | "page_title" | "page_icon">>(
    `SELECT n.id, n.user_id, n.kind, n.payload_json, n.actor_id, n.read_at, n.created_at,
            u.username, u.global_name, u.avatar_url
     FROM platform_notifications n LEFT JOIN users u ON u.id = n.actor_id
     WHERE n.user_id = ? ${options.unreadOnly ? "AND n.read_at IS NULL" : ""}
       AND (n.kind != 'theme_promo' OR ? < ?)
     ORDER BY n.created_at DESC, n.id DESC LIMIT ?`,
    [userId, nowIso(), CHRISTMAS_ENDS_ISO, options.limit ?? 50],
  );
  const requestIds = new Set<string>();
  const workspaceIds = new Set<string>();
  for (const r of rows) {
    const payload = parse(r.payload_json);
    if (r.kind === "workspace_request" && typeof payload.requestId === "string")
      requestIds.add(payload.requestId);
    if (r.kind === "workspace_approved" && typeof payload.workspaceId === "string")
      workspaceIds.add(payload.workspaceId);
  }
  const requests = new Map<string, InboxWorkspaceRequest>();
  for (const slice of chunked([...requestIds]))
    for (const row of await all<{
      id: string;
      status: InboxWorkspaceRequest["status"];
      reviewed_by: string | null;
      reviewer: string | null;
      workspace_id: string | null;
      requested_slug: string;
    }>(
      `SELECT r.id, r.status, r.reviewed_by, COALESCE(u.global_name, u.username) AS reviewer,
              r.workspace_id, r.requested_slug
       FROM workspace_requests r LEFT JOIN users u ON u.id = r.reviewed_by
       WHERE r.id IN (${placeholders(slice)})`,
      slice,
    ))
      requests.set(row.id, {
        id: row.id,
        status: row.status,
        automatic: row.status === "approved" && !row.reviewed_by,
        reviewerName: row.reviewer,
        workspaceId: row.workspace_id,
        slug: row.requested_slug,
      });
  const workspaces = new Map<string, InboxApprovedWorkspace>();
  for (const slice of chunked([...workspaceIds]))
    for (const row of await all<{ id: string } & InboxApprovedWorkspace>(
      `SELECT id, slug, name, status FROM workspace WHERE id IN (${placeholders(slice)})`,
      slice,
    ))
      workspaces.set(row.id, { slug: row.slug, name: row.name, status: row.status });
  return rows.map((r) => {
    const payload = parse(r.payload_json);
    const base: PlatformInboxRow = {
      ...r,
      page_id: null,
      page_title: null,
      page_icon: null,
      workspace_id: null,
      platform: true,
    };
    if (r.kind === "workspace_request") {
      const request = requests.get(String(payload.requestId));
      if (request) base.workspace_request = request;
    }
    if (r.kind === "workspace_approved") {
      const ws = workspaces.get(String(payload.workspaceId));
      if (ws) base.approved_workspace = ws;
    }
    return base;
  });
}

export async function platformUnreadCount(userId: string): Promise<number> {
  const row = await first<{ n: number }>(
    `SELECT COUNT(*) AS n FROM platform_notifications
     WHERE user_id = ? AND read_at IS NULL AND (kind != 'theme_promo' OR ? < ?)`,
    [userId, nowIso(), CHRISTMAS_ENDS_ISO],
  );
  return row?.n ?? 0;
}

/** With no `ids`, marks every unread one read and returns the ids it changed. */
export async function markPlatformRead(userId: string, ids?: string[]): Promise<string[]> {
  const now = nowIso();
  if (ids) {
    for (const slice of chunked([...new Set(ids)]))
      await run(
        `UPDATE platform_notifications SET read_at = ?
         WHERE user_id = ? AND read_at IS NULL AND id IN (${placeholders(slice)})`,
        [now, userId, ...slice],
      );
    return [];
  }
  const unread = (
    await all<{ id: string }>(
      "SELECT id FROM platform_notifications WHERE user_id = ? AND read_at IS NULL",
      [userId],
    )
  ).map((r) => r.id);
  for (const slice of chunked(unread))
    await run(
      `UPDATE platform_notifications SET read_at = ?
       WHERE user_id = ? AND read_at IS NULL AND id IN (${placeholders(slice)})`,
      [now, userId, ...slice],
    );
  return unread;
}

export async function markPlatformUnread(userId: string, ids: string[]): Promise<void> {
  for (const slice of chunked([...new Set(ids)]))
    await run(
      `UPDATE platform_notifications SET read_at = NULL
       WHERE user_id = ? AND read_at IS NOT NULL AND id IN (${placeholders(slice)})`,
      [userId, ...slice],
    );
}

/** Workspace notifications and platform ones in one list, newest first. */
export function mergeInbox<T extends { created_at: string; id: string }>(
  workspaceRows: T[],
  platformRows: T[],
  limit: number,
): T[] {
  if (!platformRows.length) return workspaceRows;
  return [...workspaceRows, ...platformRows]
    .sort((a, b) =>
      a.created_at === b.created_at
        ? b.id.localeCompare(a.id)
        : b.created_at.localeCompare(a.created_at),
    )
    .slice(0, limit);
}
