import { DAY } from "@/lib/time";
import type { SessionUser } from "../auth/session";
import { all, raw, run } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { createNotification } from "../db/queries/notifications";
import { queueDiscordDm } from "../notifications/dm";
import { resolvePagePermissions } from "../permissions/resolve";
import { atLeast } from "../permissions/types";
import { activeMemberIds } from "../tenancy/workspaces";

export const REMINDER_RUN_LIMIT = 500;
export const REMINDER_WINDOW_MS = 2 * DAY;

type DueReminder = {
  page_id: string;
  mention_key: string;
  user_id: string;
  remind_at: string;
  workspace_id: string;
  title: string;
};

export async function selectDueReminders(now: number): Promise<DueReminder[]> {
  return all<DueReminder>(
    `SELECT r.page_id, r.mention_key, r.user_id, r.remind_at, r.workspace_id, p.title
     FROM page_reminders r
     JOIN pages p ON p.id = r.page_id AND p.workspace_id = r.workspace_id
     JOIN workspace w ON w.id = r.workspace_id
     WHERE r.sent_at IS NULL AND r.remind_at <= ? AND r.remind_at > ?
       AND p.archived = 0 AND w.status = 'active'
     ORDER BY r.remind_at
     LIMIT ${REMINDER_RUN_LIMIT}`,
    [new Date(now).toISOString(), new Date(now - REMINDER_WINDOW_MS).toISOString()],
  );
}

const dedupeKey = (row: DueReminder) => `inline-reminder:${row.page_id}:${row.mention_key}`;

async function alreadyNotified(rows: DueReminder[]): Promise<Set<string>> {
  const done = new Set<string>();
  for (const slice of chunked(rows, 89)) {
    const found = await all<{ key: string }>(
      `SELECT key FROM jobs_dedup WHERE key IN (${placeholders(slice)})`,
      slice.map(dedupeKey),
    );
    for (const row of found) done.add(row.key);
  }
  return done;
}

async function markSent(rows: DueReminder[], at: string): Promise<void> {
  const statements = chunked(rows, 44).map((slice) =>
    raw()
      .prepare(
        `UPDATE page_reminders SET sent_at = ?
         WHERE sent_at IS NULL AND (page_id, mention_key) IN (VALUES ${slice.map(() => "(?, ?)").join(", ")})`,
      )
      .bind(at, ...slice.flatMap((row) => [row.page_id, row.mention_key])),
  );
  if (statements.length) await raw().batch(statements);
}

export async function sendInlineReminders(now = Date.now()): Promise<number> {
  const due = await selectDueReminders(now);
  if (!due.length) return 0;

  const members = new Map<string, Set<string>>();
  for (const workspaceId of new Set(due.map((row) => row.workspace_id)))
    members.set(
      workspaceId,
      await activeMemberIds(workspaceId, [
        ...new Set(due.filter((row) => row.workspace_id === workspaceId).map((row) => row.user_id)),
      ]),
    );

  const pagesByUser = new Map<string, Set<string>>();
  for (const row of due) {
    if (!members.get(row.workspace_id)?.has(row.user_id)) continue;
    const set = pagesByUser.get(row.user_id) ?? new Set<string>();
    set.add(row.page_id);
    pagesByUser.set(row.user_id, set);
  }
  const visible = new Map<string, Set<string>>();
  for (const [userId, pageIds] of pagesByUser) {
    const seen = new Set<string>();
    for (const slice of chunked([...pageIds])) {
      const levels = await resolvePagePermissions({ id: userId } as SessionUser, slice);
      for (const [id, level] of levels) if (atLeast(level, "edit")) seen.add(id);
    }
    visible.set(userId, seen);
  }

  const notified = await alreadyNotified(due);
  let sent = 0;
  for (const row of due) {
    if (notified.has(dedupeKey(row))) continue;
    if (!members.get(row.workspace_id)?.has(row.user_id)) continue;
    if (!visible.get(row.user_id)?.has(row.page_id)) continue;
    const created = await createNotification({
      userId: row.user_id,
      workspaceId: row.workspace_id,
      kind: "date_reminder",
      pageId: row.page_id,
      payload: {
        pageTitle: row.title,
        date: row.remind_at,
        mentionKey: row.mention_key,
        snippet: row.title,
      },
    });
    if (created)
      await queueDiscordDm({
        userId: row.user_id,
        workspaceId: row.workspace_id,
        kind: "date_reminder",
        pageId: row.page_id,
        snippet: row.title,
      });
    await run("INSERT OR IGNORE INTO jobs_dedup (key, expires_at) VALUES (?, ?)", [
      dedupeKey(row),
      new Date(now + 7 * DAY).toISOString(),
    ]);
    if (created) sent++;
  }

  await markSent(due, new Date(now).toISOString());
  return sent;
}
