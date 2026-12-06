import type { PropertyTypeId } from "@/database/properties/registry.types";
import type { AggregationId, GroupBucket, ViewOptions } from "@/database/types";
import type { TemplateBlock } from "./types";

export type DatabaseLayout =
  | "table"
  | "board"
  | "gallery"
  | "list"
  | "calendar"
  | "timeline"
  | "chart"
  | "map"
  | "feed"
  | "form";

export type DatabaseTemplateTint =
  | "gray"
  | "brown"
  | "orange"
  | "yellow"
  | "green"
  | "blue"
  | "purple"
  | "pink"
  | "red";

export type DatabaseTemplateCategory =
  | "projects"
  | "docs"
  | "meetings"
  | "engineering"
  | "marketing"
  | "people"
  | "school"
  | "personal"
  | "finance";

export type StatusGroupId = "todo" | "in_progress" | "complete";

export type TemplateOption = { name: string; color?: string; group?: StatusGroupId };

export const RELATION_TO = "relationTo";
export const RELATION_REVERSE = "reverseName";
export const ROLLUP_RELATION = "rollupRelation";
export const ROLLUP_TARGET = "rollupTarget";

export type DatabaseTemplateProperty = {
  name: string;
  type: PropertyTypeId;
  config?: Record<string, unknown>;
  options?: TemplateOption[];
  /** Builds a formula from the properties the chosen features leave in the database. */
  expression?: (present: ReadonlySet<string>) => string;
};

export type TemplateFilterValue = string | number | boolean | { kind: string; value?: string };

export type TemplateCondition = { property: string; operator: string; value?: TemplateFilterValue };

export type TemplateFilter = {
  op: "and" | "or";
  conditions: (TemplateCondition | TemplateFilter)[];
};

export type TemplateViewOptions = Pick<
  ViewOptions,
  | "wrap"
  | "cardSize"
  | "cardPreview"
  | "colorColumns"
  | "hideEmptyGroups"
  | "showTable"
  | "zoom"
  | "mode"
  | "showWeekends"
  | "pageIcons"
  | "rowHeight"
  | "showVerticalLines"
  | "orientation"
  | "showLegend"
  | "showDataLabels"
  | "height"
>;

export type DatabaseTemplateView = {
  name: string;
  layout: DatabaseLayout;
  /** An icon name from the app's icon set, shown on the view tab. */
  icon?: string;
  filter?: TemplateFilter;
  sorts?: { property: string; direction: "asc" | "desc" }[];
  group?: { property: string; bucket?: GroupBucket; hideEmpty?: boolean };
  /** Properties shown in this view, in order. The title is always shown first. */
  properties?: string[];
  /** Date property a calendar or timeline lays rows out by. */
  date?: string;
  chart?: {
    type: "bar" | "line" | "donut" | "number";
    x: string;
    bucket?: GroupBucket;
    aggregate?: AggregationId;
    of?: string;
  };
  aggregations?: Record<string, AggregationId>;
  options?: TemplateViewOptions;
  /** Feature ids that must be on for this view to exist. */
  requires?: string[];
};

export type DatabaseTemplateRow = {
  /** `{+3d}` style tokens become a short date relative to the day it is built. */
  title: string;
  icon?: string;
  values?: Record<string, string>;
  body?: TemplateBlock[];
};

export type DatabaseTemplatePage = {
  title: string;
  icon?: string;
  values?: Record<string, string>;
  body: TemplateBlock[];
};

export type DatabaseTemplateSource = {
  key: string;
  title: string;
  emoji?: string;
  titleName?: string;
  properties: DatabaseTemplateProperty[];
  views: [DatabaseTemplateView, ...DatabaseTemplateView[]];
  rows?: DatabaseTemplateRow[];
  /** Page templates offered by the source's New button. */
  pages?: DatabaseTemplatePage[];
};

export type DatabaseTemplateFeature = {
  id: string;
  label: string;
  icon: string;
  description: string;
  on?: boolean;
  /** Source key the properties are added to; the first source when omitted. */
  source?: string;
  requires?: string[];
  properties: DatabaseTemplateProperty[];
  /** Sample values per property, one entry per row of the source in row order. */
  samples?: Record<string, (string | null)[]>;
};

export type DatabaseTemplate = {
  id: string;
  name: string;
  description: string;
  emoji: string;
  tint: DatabaseTemplateTint;
  category: DatabaseTemplateCategory;
  keywords?: string[];
  sources: [DatabaseTemplateSource, ...DatabaseTemplateSource[]];
  features?: DatabaseTemplateFeature[];
};

type Choices = [string, string][];

export const status = (...options: [string, string, StatusGroupId][]): DatabaseTemplateProperty =>
  statusNamed("Status", ...options);

export const statusNamed = (
  name: string,
  ...options: [string, string, StatusGroupId][]
): DatabaseTemplateProperty => ({
  name,
  type: "status",
  options: options.map(([option, color, group]) => ({ name: option, color, group })),
});

export const select = (name: string, options: Choices): DatabaseTemplateProperty => ({
  name,
  type: "select",
  options: options.map(([option, color]) => ({ name: option, color })),
});

export const multi = (name: string, options: Choices): DatabaseTemplateProperty => ({
  name,
  type: "multi_select",
  options: options.map(([option, color]) => ({ name: option, color })),
});

const plain =
  (type: PropertyTypeId) =>
  (name: string, config?: Record<string, unknown>): DatabaseTemplateProperty => ({
    name,
    type,
    ...(config ? { config } : {}),
  });

export const text = plain("text");
export const date = plain("date");
export const person = plain("person");
export const files = plain("files");
export const checkbox = plain("checkbox");
export const url = plain("url");
export const email = plain("email");
export const phone = plain("phone");
export const createdTime = plain("created_time");
export const editedTime = plain("last_edited_time");
export const createdBy = plain("created_by");

export const number = (
  name: string,
  format = "number",
  extra: Record<string, unknown> = {},
): DatabaseTemplateProperty => ({ name, type: "number", config: { format, ...extra } });

export const money = (name: string) => number(name, "currency_gbp");
export const percent = (name: string, showAs: "number" | "bar" | "ring" = "number") =>
  number(name, "percent", showAs === "number" ? {} : { showAs, divideBy: 1 });

export const uniqueId = (name: string, prefix: string): DatabaseTemplateProperty => ({
  name,
  type: "unique_id",
  config: { prefix },
});

export const formula = (
  name: string,
  expression: string | ((present: ReadonlySet<string>) => string),
  config: Record<string, unknown> = {},
): DatabaseTemplateProperty => ({
  name,
  type: "formula",
  config: { ...config, ...(typeof expression === "string" ? { expression } : {}) },
  ...(typeof expression === "function" ? { expression } : {}),
});

export const relation = (
  name: string,
  target: string,
  options: { limit?: "single" | "multiple"; reverse?: string } = {},
): DatabaseTemplateProperty => ({
  name,
  type: "relation",
  config: {
    [RELATION_TO]: target,
    twoWay: true,
    limit: options.limit ?? "multiple",
    ...(options.reverse ? { [RELATION_REVERSE]: options.reverse } : {}),
  },
});

export const rollup = (
  name: string,
  through: string,
  target: string,
  fn: string,
  config: Record<string, unknown> = {},
): DatabaseTemplateProperty => ({
  name,
  type: "rollup",
  config: { [ROLLUP_RELATION]: through, [ROLLUP_TARGET]: target, function: fn, ...config },
});

export const feature = (
  id: string,
  label: string,
  icon: string,
  description: string,
  spec: Omit<DatabaseTemplateFeature, "id" | "label" | "icon" | "description">,
): DatabaseTemplateFeature => ({ id, label, icon, description, ...spec });

export const me = (property: string): TemplateFilter => ({
  op: "and",
  conditions: [{ property, operator: "contains", value: "@me" }],
});

export const where = (...conditions: (TemplateCondition | TemplateFilter)[]): TemplateFilter => ({
  op: "and",
  conditions,
});

export const notDone = (property = "Status"): TemplateCondition => ({
  property,
  operator: "group_is_not",
  value: "complete",
});

export const pastDue = (dateName: string, done: string[] = ["Done"], statusName = "Status") =>
  formula(
    "Past due",
    [
      `not empty(prop("${dateName}"))`,
      `prop("${dateName}") < today()`,
      ...done.map((name) => `prop("${statusName}") != "${name}"`),
    ].join(" and "),
  );
