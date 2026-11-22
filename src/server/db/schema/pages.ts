import type { PageStyle } from "@/lib/page-style";
import { sql } from "drizzle-orm";
import {
  blob,
  index,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { bool, json, timestamps } from "./_shared";

export const pageKinds = ["page", "database", "base"] as const;
export type PageKind = (typeof pageKinds)[number];
/**
 * Where a page hangs. `agent` is the page an AI agent keeps its personality and memory in:
 * `parent_id` is the custom agent's id, or `easel` for Easel Agent (scoped by `workspace_id`),
 * and `teamspace_id` is null. It belongs to the agent rather than to a person, never shows in
 * the sidebar, can't be moved, duplicated or put in Trash on its own, and follows its agent into
 * and out of Trash (see `src/server/ai/agents/page.ts`).
 */
export const parentTypes = ["teamspace", "page", "database", "workspace_private", "agent"] as const;
export type ParentType = (typeof parentTypes)[number];

export type PageIcon =
  | { type: "emoji"; emoji: string }
  | { type: "lucide"; name: string; color?: string }
  | { type: "file"; fileId: string };
export type CoverCredit = { source: "unsplash"; name: string; url: string };
export type PageCover =
  | { type: "gradient"; id: string; position?: number }
  | { type: "file"; fileId: string; position?: number }
  | { type: "external"; url: string; position?: number; credit?: CoverCredit };

export type BacklinksMode = "expanded" | "popover" | "off";
export type PageSettings = {
  /**
   * Whether people who can comment may also suggest edits (docs/suggestions.md). On unless
   * turned off; a database row and a base follow their own page's setting.
   */
  commenterSuggestions?: boolean;
  backlinks?: BacklinksMode;
  wiki?: boolean;
  /** Databases only: the template "New" starts from. */
  defaultTemplateId?: string | null;
  /** Databases only: layout shared by every row page. */
  rowLayout?: import("@/database/row-layout").StoredRowLayout | null;
};

export const pages = sqliteTable(
  "pages",
  {
    id: text("id").primaryKey(),
    kind: text("kind").$type<PageKind>().notNull().default("page"),
    parentType: text("parent_type").$type<ParentType>().notNull(),
    parentId: text("parent_id"),
    databaseId: text("database_id"),
    teamspaceId: text("teamspace_id"),
    title: text("title").notNull().default(""),
    description: text("description").notNull().default(""),
    iconJson: json<PageIcon>("icon_json"),
    coverJson: json<PageCover>("cover_json"),
    fullWidth: bool("full_width").notNull().default(0),
    smallText: bool("small_text").notNull().default(0),
    font: text("font").$type<"default" | "serif" | "mono">().notNull().default("default"),
    styleJson: json<Partial<PageStyle>>("style_json"),
    locked: bool("locked").notNull().default(0),
    sortIndex: real("sort_index").notNull().default(0),
    createdBy: text("created_by"),
    lastEditedBy: text("last_edited_by"),
    lastEditedAt: text("last_edited_at"),
    archived: bool("archived").notNull().default(0),
    archivedAt: text("archived_at"),
    archivedBy: text("archived_by"),
    deletedPermanentlyAt: text("deleted_permanently_at"),
    propertiesCacheJson: json<Record<string, unknown>>("properties_cache_json"),
    workspaceId: text("workspace_id"),
    verifiedBy: text("verified_by"),
    verifiedAt: text("verified_at"),
    verificationExpiresAt: text("verification_expires_at"),
    pageSettingsJson: json<PageSettings>("page_settings_json"),
    /** The body's first line, kept by the page Durable Object; shown for a page with no title. */
    firstLine: text("first_line").notNull().default(""),
    ...timestamps,
  },
  (t) => [
    index("pages_verification_expiry_idx")
      .on(t.verificationExpiresAt)
      .where(sql`verification_expires_at IS NOT NULL`),
    index("pages_ws_parent_idx").on(t.workspaceId, t.parentType, t.parentId, t.sortIndex),
    index("pages_ws_archived_idx").on(t.workspaceId, t.archived, t.archivedAt),
    index("pages_ws_kind_idx").on(t.workspaceId, t.kind, t.archived),
    index("pages_ws_edited_idx").on(t.workspaceId, t.lastEditedAt),
    index("pages_parent_idx").on(t.parentType, t.parentId, t.sortIndex),
    index("pages_parent_archived_idx").on(t.parentId, t.archived, t.sortIndex),
    index("pages_db_archived_idx").on(t.databaseId, t.archived, t.sortIndex, t.id),
    index("pages_private_idx")
      .on(t.workspaceId, t.createdBy, t.sortIndex)
      .where(sql`parent_type = 'workspace_private'`),
    index("pages_teamspace_idx").on(t.teamspaceId),
    index("pages_archived_idx").on(t.archived),
    index("pages_edited_idx").on(t.lastEditedAt),
  ],
);

export const pageDocuments = sqliteTable("page_documents", {
  pageId: text("page_id").primaryKey(),
  snapshotJson: json<any[]>("snapshot_json"),
  yjsState: blob("yjs_state"),
  plainText: text("plain_text").notNull().default(""),
  snapshotVersion: text("snapshot_version").notNull().default("0"),
  updatedAt: text("updated_at").notNull(),
});

export const pageBlockIndex = sqliteTable(
  "page_block_index",
  {
    pageId: text("page_id").notNull(),
    blockId: text("block_id").notNull(),
    blockType: text("block_type").notNull(),
    refPageId: text("ref_page_id"),
    refDatabaseId: text("ref_database_id"),
    refViewId: text("ref_view_id"),
    refFileId: text("ref_file_id"),
  },
  (t) => [
    primaryKey({ columns: [t.pageId, t.blockId] }),
    index("pbi_ref_page_idx").on(t.refPageId),
    index("pbi_ref_db_idx").on(t.refDatabaseId),
    index("pbi_ref_file_idx").on(t.refFileId),
  ],
);

export const shareRoles = ["full", "edit", "comment", "view"] as const;
export type ShareRole = (typeof shareRoles)[number];

export const pageShares = sqliteTable(
  "page_shares",
  {
    pageId: text("page_id").notNull(),
    /** `restricted` (subject id "") limits the page to people added by name; see docs/permissions.md. */
    subjectType: text("subject_type")
      .$type<"user" | "teamspace" | "everyone" | "public" | "restricted">()
      .notNull(),
    subjectId: text("subject_id").notNull().default(""),
    /** A restriction's role is what everyone else gets: `none` or `comment`. */
    role: text("role").$type<ShareRole | "none">().notNull(),
    inherited: bool("inherited").notNull().default(0),
    sourcePageId: text("source_page_id"),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.pageId, t.subjectType, t.subjectId] }),
    index("page_shares_subject_idx").on(t.subjectType, t.subjectId),
  ],
);

export const publishedPages = sqliteTable(
  "published_pages",
  {
    pageId: text("page_id").primaryKey(),
    slug: text("slug").notNull(),
    allowSearchEngines: bool("allow_search_engines").notNull().default(0),
    allowDuplicate: bool("allow_duplicate").notNull().default(0),
    publishedBy: text("published_by"),
    publishedAt: text("published_at").notNull(),
    workspaceId: text("workspace_id"),
    legacySlug: text("legacy_slug"),
  },
  (t) => [
    uniqueIndex("published_ws_slug_uq").on(t.workspaceId, t.slug),
    uniqueIndex("published_legacy_slug_uq").on(t.legacySlug).where(sql`legacy_slug IS NOT NULL`),
  ],
);

export const pageFavorites = sqliteTable(
  "page_favorites",
  {
    userId: text("user_id").notNull(),
    pageId: text("page_id").notNull(),
    sortIndex: real("sort_index").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.pageId] }),
    index("page_favorites_page_idx").on(t.pageId),
  ],
);

export const pageVisits = sqliteTable(
  "page_visits",
  {
    userId: text("user_id").notNull(),
    pageId: text("page_id").notNull(),
    visitedAt: text("visited_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.pageId] }),
    index("page_visits_recent_idx").on(t.userId, t.visitedAt),
    index("page_visits_page_idx").on(t.pageId),
  ],
);

export const accessRequests = sqliteTable(
  "access_requests",
  {
    id: text("id").primaryKey(),
    pageId: text("page_id").notNull(),
    userId: text("user_id").notNull(),
    message: text("message"),
    status: text("status").$type<"pending" | "granted" | "denied">().notNull().default("pending"),
    ...timestamps,
  },
  (t) => [index("access_requests_page_idx").on(t.pageId, t.status)],
);
