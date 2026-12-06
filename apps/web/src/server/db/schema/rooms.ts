import { blob, index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Which shared rooms (`db:<id>`, `base:<id>`) and pages (`page:<id>`) have at least one socket
 * connected. Written by the object on its first join and last leave only, and read by writers
 * (and the HTTP collaboration fallback) so nobody has to wake the object to ask.
 */
export const roomOccupancy = sqliteTable("room_occupancy", {
  roomId: text("room_id").primaryKey(),
  since: text("since").notNull(),
});

/**
 * HTTP fallback for page collaboration (see src/server/collab/http-sync.ts). Saves the Worker
 * made while the page's Durable Object slept; the object folds them in when it next loads.
 */
export const pageHttpUpdates = sqliteTable(
  "page_http_updates",
  {
    seq: integer("seq").primaryKey({ autoIncrement: true }),
    pageId: text("page_id").notNull(),
    bytes: blob("bytes").notNull(),
    userId: text("user_id"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("page_http_updates_page_idx").on(t.pageId, t.seq)],
);

/** What the Worker's HTTP save path last wrote for a page (derived-row hashes, version clock). */
export const pageHttpState = sqliteTable("page_http_state", {
  pageId: text("page_id").primaryKey(),
  textHash: text("text_hash"),
  blockHash: text("block_hash"),
  remindersHash: text("reminders_hash"),
  versionAt: integer("version_at").notNull().default(0),
  docAt: text("doc_at"),
});

/** HTTP clients on a page, renewed about once a minute; the socket side is `room_occupancy`. */
export const httpPresence = sqliteTable(
  "http_presence",
  {
    scope: text("scope").notNull(),
    clientId: integer("client_id").notNull(),
    userId: text("user_id").notNull(),
    seenAt: integer("seen_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.scope, t.clientId] })],
);

/** Bumped by each published write while an HTTP client is in the room; it polls this. */
export const roomRevs = sqliteTable("room_revs", {
  roomId: text("room_id").primaryKey(),
  rev: integer("rev").notNull().default(0),
});
