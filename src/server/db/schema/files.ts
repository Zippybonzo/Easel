import { index, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { json, timestamps } from "./_shared";

export type FileVariants = {
  thumb?: string;
  medium?: string;
  large?: string;
  blurhash?: string;
  duration?: number;
  pages?: number;
};

export const files = sqliteTable(
  "files",
  {
    id: text("id").primaryKey(),
    r2Key: text("r2_key").notNull(),
    name: text("name").notNull(),
    mime: text("mime").notNull(),
    size: real("size").notNull(),
    width: real("width"),
    height: real("height"),
    sha256: text("sha256").notNull(),
    uploadedBy: text("uploaded_by"),
    status: text("status").$type<"pending" | "ready" | "failed">().notNull().default("pending"),
    variantsJson: json<FileVariants>("variants_json"),
    teamspaceId: text("teamspace_id"),
    workspaceId: text("workspace_id"),
    kind: text("kind").$type<"upload" | "export">().notNull().default("upload"),
    ...timestamps,
  },
  (t) => [
    index("files_ws_sha_idx").on(t.workspaceId, t.sha256, t.status),
    index("files_ws_usage_idx").on(t.workspaceId, t.kind, t.status, t.size),
    uniqueIndex("files_r2key_uq").on(t.r2Key),
    index("files_sha_idx").on(t.sha256),
    index("files_uploader_idx").on(t.uploadedBy),
  ],
);

export const fileRefs = sqliteTable(
  "file_refs",
  {
    fileId: text("file_id").notNull(),
    refType: text("ref_type")
      .$type<"block" | "property" | "icon" | "cover" | "comment" | "workspace" | "form">()
      .notNull(),
    refId: text("ref_id").notNull(),
    pageId: text("page_id"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.fileId, t.refType, t.refId] }),
    index("file_refs_page_idx").on(t.pageId),
    index("file_refs_file_idx").on(t.fileId),
  ],
);
