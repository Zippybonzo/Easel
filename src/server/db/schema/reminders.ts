import { index, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const pageReminders = sqliteTable(
  "page_reminders",
  {
    pageId: text("page_id").notNull(),
    blockId: text("block_id").notNull(),
    mentionKey: text("mention_key").notNull(),
    userId: text("user_id").notNull(),
    remindAt: text("remind_at").notNull(),
    workspaceId: text("workspace_id").notNull(),
    sentAt: text("sent_at"),
  },
  (t) => [
    primaryKey({ columns: [t.pageId, t.mentionKey] }),
    index("page_reminders_due_idx").on(t.sentAt, t.remindAt),
    index("page_reminders_ws_idx").on(t.workspaceId),
  ],
);
