export type ReminderRow = {
  blockId: string;
  mentionKey: string;
  userId: string;
  remindAt: string;
};

export const MAX_PAGE_REMINDERS = 50;

const cyrb53 = (input: string, seed: number): number => {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
};

export function mentionKey(
  blockId: string,
  date: string,
  reminder: string,
  userId: string,
): string {
  const input = JSON.stringify([blockId, date, reminder, userId]);
  return `${cyrb53(input, 0).toString(36)}${cyrb53(input, 1).toString(36)}`;
}

const str = (value: unknown): string => (typeof value === "string" ? value : "");

export function reminderFromMention(
  blockId: string,
  props: Record<string, unknown> | undefined,
): ReminderRow | null {
  if (!props || props.kind !== "date") return null;
  const reminder = str(props.reminder);
  const userId = str(props.remindUser);
  if (!reminder || !userId) return null;
  const at = new Date(reminder).getTime();
  if (!Number.isFinite(at)) return null;
  return {
    blockId,
    mentionKey: mentionKey(blockId, str(props.date), reminder, userId),
    userId,
    remindAt: new Date(at).toISOString(),
  };
}

export function collectReminder(
  out: ReminderRow[],
  blockId: string,
  props: Record<string, unknown> | undefined,
): void {
  if (out.length >= MAX_PAGE_REMINDERS) return;
  const row = reminderFromMention(blockId, props);
  if (row && !out.some((existing) => existing.mentionKey === row.mentionKey)) out.push(row);
}

export function reminderStatements(
  db: D1Database,
  pageId: string,
  rows: ReminderRow[],
): D1PreparedStatement[] {
  const statements = [
    db
      .prepare(
        "DELETE FROM page_reminders WHERE page_id = ? AND mention_key NOT IN (SELECT value FROM json_each(?))",
      )
      .bind(pageId, JSON.stringify(rows.map((row) => row.mentionKey))),
  ];
  for (const row of rows)
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO page_reminders (page_id, block_id, mention_key, user_id, remind_at, workspace_id, sent_at)
           SELECT ?, ?, ?, ?, ?, workspace_id, NULL FROM pages WHERE id = ? AND workspace_id IS NOT NULL`,
        )
        .bind(pageId, row.blockId, row.mentionKey, row.userId, row.remindAt, pageId),
    );
  return statements;
}
