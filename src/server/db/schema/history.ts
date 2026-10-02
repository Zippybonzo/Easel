import { index, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { json } from "./_shared";

export const versionReasons = ["interval", "manual", "restore", "pre_restore", "import"] as const;
export type VersionReason = (typeof versionReasons)[number];

export const pageVersions = sqliteTable(
  "page_versions",
  {
    id: text("id").primaryKey(),
    pageId: text("page_id").notNull(),
    snapshotJson: json<any[]>("snapshot_json"),
    propertiesJson: json<Record<string, any>>("properties_json"),
    title: text("title"),
    iconJson: json<any>("icon_json"),
    coverJson: json<any>("cover_json"),
    description: text("description"),
    plainText: text("plain_text"),
    createdBy: text("created_by"),
    createdAt: text("created_at").notNull(),
    reason: text("reason").$type<VersionReason>().notNull().default("interval"),
  },
  (t) => [index("page_versions_page_idx").on(t.pageId, t.createdAt)],
);

export const activity = sqliteTable(
  "activity",
  {
    id: text("id").primaryKey(),
    actorId: text("actor_id"),
    pageId: text("page_id"),
    databaseId: text("database_id"),
    teamspaceId: text("teamspace_id"),
    kind: text("kind").notNull(),
    payloadJson: json<Record<string, any>>("payload_json"),
    workspaceId: text("workspace_id"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("activity_ws_created_idx").on(t.workspaceId, t.createdAt),
    index("activity_page_idx").on(t.pageId, t.createdAt),
    index("activity_actor_idx").on(t.actorId, t.createdAt),
    index("activity_created_idx").on(t.createdAt),
  ],
);

export const propertyHistory = sqliteTable(
  "property_history",
  {
    id: text("id").primaryKey(),
    pageId: text("page_id").notNull(),
    propertyId: text("property_id").notNull(),
    oldValueJson: json<any>("old_value_json"),
    newValueJson: json<any>("new_value_json"),
    actorId: text("actor_id"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("property_history_page_idx").on(t.pageId, t.createdAt)],
);
