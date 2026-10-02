import type { PropertyTypeId } from "@/database/properties/registry.types";
import type { FilterGroup, GroupSpec, SortSpec, ViewOptions } from "@/database/types";
import { index, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { bool, json, timestamps } from "./_shared";

export const databases = sqliteTable("databases", {
  pageId: text("page_id").primaryKey(),
  isInline: bool("is_inline").notNull().default(0),
  descriptionJson: json<any[]>("description_json"),
  titlePropertyId: text("title_property_id").notNull(),
  nextId: real("next_id").notNull().default(1),
  depGraphJson: json<Record<string, string[]>>("dep_graph_json"),
  timeDependent: bool("time_dependent").notNull().default(0),
  sourceTitle: text("source_title"),
  ...timestamps,
});

export const databaseSources = sqliteTable(
  "database_sources",
  {
    containerId: text("container_id").notNull(),
    sourceId: text("source_id").notNull(),
    sortIndex: real("sort_index").notNull().default(0),
    createdBy: text("created_by"),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.containerId, t.sourceId] }),
    index("database_sources_source_idx").on(t.sourceId),
  ],
);

export const properties = sqliteTable(
  "properties",
  {
    id: text("id").primaryKey(),
    databaseId: text("database_id").notNull(),
    name: text("name").notNull(),
    type: text("type").$type<PropertyTypeId>().notNull(),
    description: text("description"),
    configJson: json<Record<string, any>>("config_json").notNull(),
    sortIndex: real("sort_index").notNull().default(0),
    hiddenByDefault: bool("hidden_by_default").notNull().default(0),
    width: real("width"),
    deletedAt: text("deleted_at"),
    ...timestamps,
  },
  (t) => [
    index("properties_db_idx").on(t.databaseId, t.sortIndex),
    index("properties_type_idx").on(t.type),
  ],
);

export const propertyValues = sqliteTable(
  "property_values",
  {
    pageId: text("page_id").notNull(),
    propertyId: text("property_id").notNull(),
    valueJson: json<any>("value_json"),
    valueText: text("value_text"),
    valueNumber: real("value_number"),
    valueDate: text("value_date"),
    valueDateEnd: text("value_date_end"),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.pageId, t.propertyId] }),
    index("pv_prop_number_idx").on(t.propertyId, t.valueNumber),
    index("pv_prop_date_idx").on(t.propertyId, t.valueDate),
    index("pv_prop_text_idx").on(t.propertyId, t.valueText),
    index("pv_prop_page_idx").on(t.propertyId, t.pageId),
  ],
);

export const relations = sqliteTable(
  "relations",
  {
    fromPageId: text("from_page_id").notNull(),
    fromPropertyId: text("from_property_id").notNull(),
    toPageId: text("to_page_id").notNull(),
    sortIndex: real("sort_index").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.fromPageId, t.fromPropertyId, t.toPageId] }),
    index("relations_to_idx").on(t.toPageId),
    index("relations_prop_idx").on(t.fromPropertyId),
  ],
);

export const selectOptions = sqliteTable(
  "select_options",
  {
    id: text("id").primaryKey(),
    propertyId: text("property_id").notNull(),
    name: text("name").notNull(),
    color: text("color").notNull().default("default"),
    sortIndex: real("sort_index").notNull().default(0),
    group: text("group"),
    ...timestamps,
  },
  (t) => [index("select_options_prop_idx").on(t.propertyId, t.sortIndex)],
);

export const viewLayouts = [
  "table",
  "board",
  "gallery",
  "list",
  "calendar",
  "timeline",
  "chart",
  "map",
  "feed",
  "form",
  "dashboard",
] as const;
export type ViewLayout = (typeof viewLayouts)[number];

export const views = sqliteTable(
  "views",
  {
    id: text("id").primaryKey(),
    databaseId: text("database_id").notNull(),
    name: text("name").notNull(),
    layout: text("layout").$type<ViewLayout>().notNull(),
    icon: text("icon"),
    sortIndex: real("sort_index").notNull().default(0),
    filterJson: json<FilterGroup>("filter_json"),
    sortsJson: json<SortSpec[]>("sorts_json"),
    groupJson: json<GroupSpec>("group_json"),
    subGroupJson: json<GroupSpec>("sub_group_json"),
    visiblePropertiesJson: json<string[]>("visible_properties_json"),
    optionsJson: json<ViewOptions>("options_json"),
    isDefault: bool("is_default").notNull().default(0),
    createdBy: text("created_by"),
    locked: bool("locked").notNull().default(0),
    ownerBlockId: text("owner_block_id"),
    ownerPageId: text("owner_page_id"),
    containerId: text("container_id"),
    ...timestamps,
  },
  (t) => [
    index("views_db_idx").on(t.databaseId, t.sortIndex),
    index("views_owner_block_idx").on(t.ownerBlockId),
    index("views_container_idx").on(t.containerId, t.sortIndex),
  ],
);

export type FormSettings = {
  title: string;
  description?: any[];
  submitLabel: string;
  confirmationType: "message" | "redirect";
  confirmationMessage?: string;
  redirectUrl?: string;
  requireLogin: boolean;
  onePerUser: boolean;
  accepting: boolean;
  closesAt?: string;
  responseLimit?: number;
  notifyInApp: boolean;
  notifyDiscord: boolean;
  anonymousResponses?: boolean;
  honeypot?: boolean;
  minFillSeconds?: number;
  hiddenDefaults?: Record<string, unknown>;
  submitterPropertyId?: string;
  coverJson?: any;
  iconJson?: any;
};

export const forms = sqliteTable(
  "forms",
  {
    viewId: text("view_id").primaryKey(),
    documentJson: json<any[]>("document_json").notNull(),
    settingsJson: json<FormSettings>("settings_json").notNull(),
    publicToken: text("public_token").notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex("forms_token_uq").on(t.publicToken)],
);

export const formSubmissions = sqliteTable(
  "form_submissions",
  {
    id: text("id").primaryKey(),
    formViewId: text("form_view_id").notNull(),
    pageId: text("page_id").notNull(),
    submittedBy: text("submitted_by"),
    ipHash: text("ip_hash"),
    submittedAt: text("submitted_at").notNull(),
  },
  (t) => [
    index("form_submissions_view_idx").on(t.formViewId, t.submittedAt),
    index("form_submissions_user_idx").on(t.formViewId, t.submittedBy),
  ],
);
