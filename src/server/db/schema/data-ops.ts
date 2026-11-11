import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const dataOperations = sqliteTable(
  "data_operations",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    databaseId: text("database_id").notNull(),
    name: text("name").notNull(),
    specJson: text("spec_json").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    lastRunAt: text("last_run_at"),
  },
  (t) => [index("data_operations_db_idx").on(t.workspaceId, t.databaseId)],
);

export const dataOperationRuns = sqliteTable(
  "data_operation_runs",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    databaseId: text("database_id").notNull(),
    operationId: text("operation_id"),
    specJson: text("spec_json").notNull(),
    status: text("status").notNull(),
    total: integer("total").notNull().default(0),
    processed: integer("processed").notNull().default(0),
    rowsChanged: integer("rows_changed").notNull().default(0),
    cellsChanged: integer("cells_changed").notNull().default(0),
    createdCount: integer("created_count").notNull().default(0),
    cursor: text("cursor"),
    error: text("error"),
    createdBy: text("created_by").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    finishedAt: text("finished_at"),
  },
  (t) => [index("data_operation_runs_db_idx").on(t.workspaceId, t.databaseId, t.createdAt)],
);

export const dataOperationCells = sqliteTable(
  "data_operation_cells",
  {
    runId: text("run_id").notNull(),
    pageId: text("page_id").notNull(),
    propertyId: text("property_id").notNull(),
    databaseId: text("database_id").notNull(),
    beforeJson: text("before_json"),
    afterJson: text("after_json"),
    reverted: integer("reverted").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.runId, t.pageId, t.propertyId] })],
);
