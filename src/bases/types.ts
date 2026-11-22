export const FIELD_TYPES = [
  "text",
  "long_text",
  "number",
  "currency",
  "percent",
  "checkbox",
  "single_select",
  "multi_select",
  "date",
  "email",
  "url",
  "phone",
  "rating",
  "user",
  "attachment",
  "autonumber",
  "created_time",
  "modified_time",
  "created_by",
  "modified_by",
  "link",
  "lookup",
  "rollup",
  "count",
  "formula",
  "button",
] as const;

export type FieldType = (typeof FIELD_TYPES)[number];

/** Types that own a physical column `c_<fieldId>` in the record table. */
export const STORED_TYPES: ReadonlySet<FieldType> = new Set<FieldType>([
  "text",
  "long_text",
  "number",
  "currency",
  "percent",
  "checkbox",
  "single_select",
  "multi_select",
  "date",
  "email",
  "url",
  "phone",
  "rating",
  "user",
  "attachment",
]);

/** Types whose value the system computes; they are never written by people. */
export const COMPUTED_TYPES: ReadonlySet<FieldType> = new Set<FieldType>([
  "autonumber",
  "created_time",
  "modified_time",
  "created_by",
  "modified_by",
  "lookup",
  "rollup",
  "count",
  "formula",
  "button",
]);

export const TEXT_TYPES: ReadonlySet<FieldType> = new Set<FieldType>([
  "text",
  "long_text",
  "email",
  "url",
  "phone",
]);

export const NUMBER_TYPES: ReadonlySet<FieldType> = new Set<FieldType>([
  "number",
  "currency",
  "percent",
  "rating",
  "autonumber",
  "count",
]);

export type SelectOption = { id: string; name: string; color: string };

export type RollupFn =
  | "sum"
  | "avg"
  | "min"
  | "max"
  | "count"
  | "count_values"
  | "count_unique"
  | "concat";

export const ROLLUP_FNS: RollupFn[] = [
  "sum",
  "avg",
  "min",
  "max",
  "count",
  "count_values",
  "count_unique",
  "concat",
];

export type FieldConfig = {
  precision?: number;
  thousands?: boolean;
  symbol?: string;
  max?: number;
  includeTime?: boolean;
  dateFormat?: "iso" | "local" | "us" | "eu";
  options?: SelectOption[];
  multiple?: boolean;
  /** link */
  tableId?: string;
  inverseFieldId?: string | null;
  junction?: string;
  side?: "a" | "b";
  /** lookup / rollup / count */
  linkFieldId?: string;
  fieldId?: string;
  fn?: RollupFn;
  /** formula */
  expression?: string;
  /** How the formula's result filters and sorts; set by the server when it compiles. */
  resultKind?: "number" | "text" | "checkbox" | "date";
  /** button */
  label?: string;
  automationId?: string | null;
  color?: string;
  description?: string;
};

export type BaseField = {
  id: string;
  tableId: string;
  name: string;
  type: FieldType;
  config: FieldConfig;
  position: number;
};

export type BaseTable = {
  id: string;
  name: string;
  position: number;
  primaryFieldId: string | null;
  icon?: string | null;
};

export type ViewType = "grid" | "kanban" | "gallery" | "calendar";

export type FilterCondition = { fieldId: string; operator: string; value?: unknown };
export type FilterGroup = { op: "and" | "or"; conditions: (FilterCondition | FilterGroup)[] };
export type SortSpec = { fieldId: string; dir: "asc" | "desc" };
export type ColorRule = { id: string; color: string; filter: FilterGroup };

export type AggregateFn =
  | "none"
  | "count"
  | "empty"
  | "filled"
  | "percent_empty"
  | "percent_filled"
  | "unique"
  | "sum"
  | "avg"
  | "min"
  | "max"
  | "checked"
  | "unchecked";

export type ViewConfig = {
  filter?: FilterGroup | null;
  sorts?: SortSpec[];
  groupBy?: { fieldId: string; dir: "asc" | "desc" } | null;
  hidden?: string[];
  order?: string[];
  widths?: Record<string, number>;
  rowHeight?: "short" | "medium" | "tall" | "extra";
  colorRules?: ColorRule[];
  colorBySelect?: string | null;
  aggregates?: Record<string, AggregateFn>;
  frozen?: number;
  /** A locked view keeps its filters, sorts, grouping and fields until someone unlocks it. */
  locked?: boolean;
  /** A personal view is listed only for this user; everyone else never sees it. */
  personalFor?: string | null;
  /** kanban / gallery / calendar */
  stackFieldId?: string | null;
  dateFieldId?: string | null;
  coverFieldId?: string | null;
};

export type BaseView = {
  id: string;
  tableId: string;
  name: string;
  type: ViewType;
  position: number;
  config: ViewConfig;
};

export type StorageDriver = "d1" | "shared";
export type MemberAccess = "edit" | "read" | "none";

export type BaseSummary = {
  id: string;
  workspaceId: string;
  name: string;
  icon: string | null;
  /** The page icon as stored on the base's page (emoji, icon or file). */
  pageIcon: { type: string; [k: string]: unknown } | null;
  color: string | null;
  storage: StorageDriver;
  memberAccess: MemberAccess;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type BaseAccess = "none" | "read" | "edit" | "manage";

export type BaseBundle = {
  base: BaseSummary;
  access: BaseAccess;
  tables: BaseTable[];
  fields: BaseField[];
  views: BaseView[];
};

export type RecordDTO = {
  id: number;
  createdAt: string;
  updatedAt: string;
  createdBy: string | null;
  updatedBy: string | null;
  cells: Record<string, unknown>;
  /**
   * Set when the record is restricted (docs/permissions.md): `member` says whether the viewer
   * is one of the people added. A non-member only ever sees a `comment` record (read-only).
   */
  restricted?: { mode: "hidden" | "comment"; member: boolean; people: number };
};

export type LinkRef = { id: number; label: string };
export type Attachment = { id: string; name: string; size: number; mime: string };

export type GroupInfo = {
  key: unknown;
  count: number;
  /** The view's column summaries worked out for this group alone, by field id. */
  values?: Record<string, number | string | null>;
};

export type QueryResult = {
  records: RecordDTO[];
  total: number;
  offset: number;
  groups?: GroupInfo[];
  nextCursor?: number | null;
};

export const ROW_HEIGHTS: Record<NonNullable<ViewConfig["rowHeight"]>, number> = {
  short: 33,
  medium: 56,
  tall: 88,
  extra: 128,
};

export const MAX_FIELDS_PER_TABLE = 90;
export const MAX_TABLES_PER_BASE = 50;
export const MAX_OPTIONS = 500;
export const PAGE_LIMIT = 500;
