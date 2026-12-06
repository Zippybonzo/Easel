import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/**
 * The registry of Bases. Everything inside a base (tables, fields, records, automations,
 * interfaces, forms) lives in the base's own database; only what must be found without
 * opening it is kept here.
 */
export const bases = sqliteTable(
  "bases",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    name: text("name").notNull(),
    icon: text("icon"),
    color: text("color"),
    storage: text("storage", { enum: ["d1", "shared"] }).notNull(),
    databaseId: text("database_id"),
    memberAccess: text("member_access", { enum: ["edit", "read", "none"] })
      .notNull()
      .default("edit"),
    createdBy: text("created_by").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    deletedAt: text("deleted_at"),
  },
  (t) => [index("bases_ws_idx").on(t.workspaceId, t.deletedAt)],
);

/** Public form and incoming-webhook tokens, resolved without knowing the base. */
export const baseTokens = sqliteTable(
  "base_tokens",
  {
    token: text("token").primaryKey(),
    kind: text("kind", { enum: ["form", "webhook"] }).notNull(),
    workspaceId: text("workspace_id").notNull(),
    baseId: text("base_id").notNull(),
    targetId: text("target_id").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("base_tokens_target_uq").on(t.baseId, t.kind, t.targetId)],
);

/** Due times for scheduled automations and connector syncs, read by the hourly cron. */
export const baseSchedules = sqliteTable(
  "base_schedules",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    baseId: text("base_id").notNull(),
    kind: text("kind", { enum: ["automation", "sync"] }).notNull(),
    nextRunAt: text("next_run_at").notNull(),
    enabled: integer("enabled").notNull().default(1),
  },
  (t) => [
    index("base_schedules_due_idx").on(t.enabled, t.nextRunAt),
    index("base_schedules_base_idx").on(t.baseId),
  ],
);
