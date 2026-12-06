import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { json, timestamps } from "./_shared";

export type RecordRestrictionMode = "hidden" | "comment";

/** A restricted base record: only `membersJson` may open it (`hidden`) or change it (`comment`). */
export const recordRestrictions = sqliteTable(
  "record_restrictions",
  {
    baseId: text("base_id").notNull(),
    tableId: text("table_id").notNull(),
    recordId: integer("record_id").notNull(),
    mode: text("mode").$type<RecordRestrictionMode>().notNull(),
    membersJson: json<string[]>("members_json").notNull(),
    createdBy: text("created_by"),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.baseId, t.tableId, t.recordId] })],
);

export const suggestionTargets = ["block", "row", "record"] as const;
export type SuggestionTarget = (typeof suggestionTargets)[number];
/** Blocks: replace, insert, delete. Rows and records: update (one cell), create, delete. */
export type SuggestionOp = "replace" | "insert" | "delete" | "update" | "create";
export type SuggestionStatus = "open" | "accepted" | "rejected" | "withdrawn";

export const suggestions = sqliteTable(
  "suggestions",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    pageId: text("page_id").notNull(),
    target: text("target").$type<SuggestionTarget>().notNull(),
    op: text("op").$type<SuggestionOp>().notNull(),
    itemKey: text("item_key").notNull(),
    targetId: text("target_id"),
    tableId: text("table_id"),
    fieldId: text("field_id"),
    anchorId: text("anchor_id"),
    placement: text("placement").$type<"after" | "before" | "child">(),
    beforeJson: json<unknown>("before_json"),
    afterJson: json<unknown>("after_json"),
    authorId: text("author_id").notNull(),
    status: text("status").$type<SuggestionStatus>().notNull().default("open"),
    resolvedBy: text("resolved_by"),
    resolvedAt: text("resolved_at"),
    ...timestamps,
  },
  (t) => [
    index("suggestions_page_status_idx").on(t.pageId, t.status, t.createdAt),
    uniqueIndex("suggestions_open_item_uq")
      .on(t.pageId, t.authorId, t.itemKey)
      .where(sql`status = 'open'`),
  ],
);
