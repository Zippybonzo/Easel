import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { json } from "./_shared";

export const databaseAutomations = sqliteTable(
  "database_automations",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    databaseId: text("database_id").notNull(),
    name: text("name").notNull(),
    enabled: integer("enabled").notNull().default(1),
    triggerJson: json<Record<string, any>>("trigger_json").notNull(),
    actionsJson: json<Record<string, any>[]>("actions_json").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    lastRunAt: text("last_run_at"),
    runCount: integer("run_count").notNull().default(0),
    lastError: text("last_error"),
    nextRunAt: text("next_run_at"),
  },
  (t) => [
    index("database_automations_db_idx").on(t.databaseId, t.enabled),
    index("database_automations_ws_idx").on(t.workspaceId, t.databaseId),
    index("database_automations_due_idx").on(t.enabled, t.nextRunAt),
  ],
);

export const automationRate = sqliteTable(
  "automation_rate",
  {
    workspaceId: text("workspace_id").notNull(),
    bucket: text("bucket").notNull(),
    runs: integer("runs").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.bucket] })],
);
