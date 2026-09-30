import { index, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { json } from "./_shared";

export const jobsDedup = sqliteTable("jobs_dedup", {
  key: text("key").primaryKey(),
  expiresAt: text("expires_at").notNull(),
});

export const jobFailures = sqliteTable(
  "job_failures",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    payloadJson: json<Record<string, any>>("payload_json").notNull(),
    error: text("error"),
    attempts: text("attempts").notNull().default("0"),
    workspaceId: text("workspace_id"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("job_failures_created_idx").on(t.createdAt),
    index("job_failures_ws_idx").on(t.workspaceId, t.createdAt),
  ],
);

export const importJobs = sqliteTable(
  "import_jobs",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    kind: text("kind").notNull(),
    status: text("status").$type<"queued" | "running" | "done" | "failed">().notNull(),
    progress: text("progress").notNull().default("0"),
    total: text("total").notNull().default("0"),
    message: text("message"),
    resultJson: json<Record<string, any>>("result_json"),
    workspaceId: text("workspace_id"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("import_jobs_user_idx").on(t.userId, t.createdAt),
    index("import_jobs_ws_user_idx").on(t.workspaceId, t.userId, t.createdAt),
  ],
);

export const searchRowmap = sqliteTable(
  "search_rowmap",
  {
    rowid: text("rowid").primaryKey(),
    pageId: text("page_id").notNull(),
    workspaceId: text("workspace_id"),
  },
  (t) => [index("search_rowmap_ws_idx").on(t.workspaceId)],
);
