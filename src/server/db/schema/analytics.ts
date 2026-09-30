import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const pageViewDaily = sqliteTable(
  "page_view_daily",
  {
    pageId: text("page_id").notNull(),
    day: text("day").notNull(),
    workspaceId: text("workspace_id").notNull(),
    views: integer("views").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.pageId, t.day] }),
    index("page_view_daily_day_idx").on(t.day),
    index("page_view_daily_ws_idx").on(t.workspaceId),
  ],
);

export const pageViewerDaily = sqliteTable(
  "page_viewer_daily",
  {
    pageId: text("page_id").notNull(),
    day: text("day").notNull(),
    userId: text("user_id").notNull(),
    workspaceId: text("workspace_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.pageId, t.day, t.userId] }),
    index("page_viewer_daily_day_idx").on(t.day),
    index("page_viewer_daily_ws_idx").on(t.workspaceId),
  ],
);
