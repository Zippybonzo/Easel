import { index, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const calendarFeedKinds = ["private", "public"] as const;
export type CalendarFeedKind = (typeof calendarFeedKinds)[number];

export const calendarFeeds = sqliteTable(
  "calendar_feeds",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    databaseId: text("database_id").notNull(),
    viewId: text("view_id").notNull(),
    propertyId: text("property_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    kind: text("kind").$type<CalendarFeedKind>().notNull(),
    createdAt: text("created_at").notNull(),
    lastAccessedAt: text("last_accessed_at"),
    revokedAt: text("revoked_at"),
  },
  (t) => [
    uniqueIndex("calendar_feeds_token_uq").on(t.tokenHash),
    index("calendar_feeds_user_idx").on(t.workspaceId, t.userId),
    index("calendar_feeds_view_idx").on(t.viewId),
    index("calendar_feeds_db_idx").on(t.databaseId),
  ],
);
