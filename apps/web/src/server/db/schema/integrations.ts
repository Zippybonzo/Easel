import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { bool, json, timestamps } from "./_shared";

export const webhookEvents = [
  "page.created",
  "page.updated",
  "page.deleted",
  "row.created",
  "row.updated",
  "comment.created",
] as const;
export type WebhookEvent = (typeof webhookEvents)[number];

export const workspaceWebhooks = sqliteTable(
  "workspace_webhooks",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    name: text("name").notNull(),
    url: text("url").notNull(),
    secret: text("secret").notNull(),
    eventsJson: json<WebhookEvent[]>("events_json").notNull(),
    enabled: bool("enabled").notNull().default(1),
    createdBy: text("created_by"),
    lastDeliveryAt: text("last_delivery_at"),
    lastStatus: integer("last_status"),
    lastError: text("last_error"),
    lastEvent: text("last_event"),
    failureCount: integer("failure_count").notNull().default(0),
    ...timestamps,
  },
  (t) => [index("workspace_webhooks_ws_idx").on(t.workspaceId, t.createdAt)],
);

export const workspaceEmoji = sqliteTable(
  "workspace_emoji",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    name: text("name").notNull(),
    fileId: text("file_id").notNull(),
    createdBy: text("created_by"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("workspace_emoji_name_uq").on(t.workspaceId, t.name),
    index("workspace_emoji_file_idx").on(t.fileId),
  ],
);

/** Pictures anyone in the workspace can send in chat as a message of their own. */
export const workspaceStickers = sqliteTable(
  "workspace_stickers",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    name: text("name").notNull(),
    fileId: text("file_id").notNull(),
    createdBy: text("created_by"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("workspace_stickers_name_uq").on(t.workspaceId, t.name),
    index("workspace_stickers_file_idx").on(t.fileId),
  ],
);

/**
 * A workspace's Grafana connection. It lives apart from `workspace.settings_json` because every
 * member can read the settings, and the token must only ever leave the server towards Grafana.
 */
export const workspaceGrafana = sqliteTable("workspace_grafana", {
  workspaceId: text("workspace_id").primaryKey(),
  /** Grafana's root URL with no trailing slash, sub-path included (https://example.com/grafana). */
  url: text("url").notNull(),
  /** A service account token. Viewer is enough: Easel only lists data sources and queries them. */
  token: text("token").notNull(),
  defaultDatasourceUid: text("default_datasource_uid"),
  updatedBy: text("updated_by"),
  ...timestamps,
});
