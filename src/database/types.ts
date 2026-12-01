import type { PropertyTypeId } from "./properties/registry.types";

export type FilterCondition = { property: string; operator: string; value?: any };
export type FilterGroup = { op: "and" | "or"; conditions: (FilterCondition | FilterGroup)[] };
export const isGroup = (n: FilterCondition | FilterGroup): n is FilterGroup =>
  (n as FilterGroup).conditions !== undefined;

export type SortSpec = { property: string; direction: "asc" | "desc" };

export type GroupBucket =
  | "exact"
  | "alphabetical"
  | "relative"
  | "day"
  | "week"
  | "month"
  | "year"
  | "range";

export type GroupSpec = {
  propertyId: string;
  bucket?: GroupBucket;
  rangeSize?: number;
  hideEmpty?: boolean;
  order?: string[];
  hidden?: string[];
  collapsed?: string[];
  /** Which way the groups run when they have no manual order. Empty groups always come last. */
  direction?: "asc" | "desc";
};

export type AggregationId =
  | "none"
  | "count_all"
  | "count_values"
  | "count_unique_values"
  | "count_empty"
  | "count_not_empty"
  | "percent_empty"
  | "percent_not_empty"
  | "sum"
  | "average"
  | "median"
  | "min"
  | "max"
  | "range"
  | "earliest_date"
  | "latest_date"
  | "date_range"
  | "checked"
  | "unchecked"
  | "percent_checked"
  | "percent_unchecked"
  | "percent_per_group"
  | "show_original";

export const aggregationLabels: Record<AggregationId, string> = {
  none: "None",
  count_all: "Count all",
  count_values: "Count values",
  count_unique_values: "Count unique values",
  count_empty: "Count empty",
  count_not_empty: "Count not empty",
  percent_empty: "Percent empty",
  percent_not_empty: "Percent not empty",
  sum: "Sum",
  average: "Average",
  median: "Median",
  min: "Min",
  max: "Max",
  range: "Range",
  earliest_date: "Earliest date",
  latest_date: "Latest date",
  date_range: "Date range",
  checked: "Checked",
  unchecked: "Unchecked",
  percent_checked: "Percent checked",
  percent_unchecked: "Percent unchecked",
  percent_per_group: "Percent per group",
  show_original: "Show original",
};

/**
 * "Conditional color": rows (or one property's cells) that match the filter take the colour.
 * The first matching rule wins for the row and for each property.
 */
export type ColorRule = {
  id: string;
  filter: FilterGroup;
  color: string;
  /** Colour just this property's cell; absent or null colours the whole row. */
  propertyId?: string | null;
};

export type TableOptions = {
  wrap?: boolean;
  /** Keep the row of filter chips folded away; the filter button still edits them. */
  hideFilterBar?: boolean;
  colorRules?: ColorRule[];
  frozenPropertyId?: string | null;
  showVerticalLines?: boolean;
  aggregations?: Record<string, AggregationId>;
  openAs?: "side" | "center" | "full";
  /**
   * Sub-items: rows nest under the row that lists them in the "Sub-item" relation. `mode` is how
   * they show, `filterMode` whether a sub-item whose parent is filtered out still shows (on its
   * own, "all") or goes away with it ("parents"), `toggleOnTitle` where the nesting toggle sits.
   */
  subItems?: {
    relationPropertyId: string;
    mode?: "nested" | "flat";
    filterMode?: "parents" | "all";
    toggleOnTitle?: boolean;
  } | null;
  rowHeight?: "small" | "medium" | "large";
  showRowNumbers?: boolean;
  manualOrder?: Record<string, string[]>;
  columnOrder?: string[];
  columnWidths?: Record<string, number>;
  loadLimit?: number;
  repeat?: RepeatConfig | null;
  defaultTemplateId?: string | null;
  pageIcons?: boolean;
  showTitle?: boolean;
};

export type BoardOptions = TableOptions & {
  cardSize?: "small" | "medium" | "large";
  cardPreview?: "none" | "cover" | "content" | string;
  colorColumns?: boolean;
  hideEmptyGroups?: boolean;
  fitImage?: boolean;
  aggregation?: AggregationId;
};

export type GalleryOptions = BoardOptions;
export type ListOptions = TableOptions;

export type CalendarOptions = TableOptions & {
  dateProperty?: string;
  endDateProperty?: string | null;
  showWeekends?: boolean;
  startWeekOn?: 0 | 1;
  mode?: "month" | "week";
};

export type TimelineZoom = "day" | "week" | "biweek" | "month" | "quarter" | "year";

export type TimelineOptions = TableOptions & {
  dateProperty?: string;
  endDateProperty?: string | null;
  showTable?: boolean;
  tablePropertyIds?: string[];
  tableWidths?: Record<string, number>;
  zoom?: TimelineZoom | "hours";
  colorPropertyId?: string | null;
  showWeekends?: boolean;
  dependencies?: { relationPropertyId: string } | null;
};

export type ChartOptions = TableOptions & {
  chartType: "bar" | "line" | "donut" | "number";
  xAxis: {
    propertyId: string;
    bucket?: GroupBucket;
    rangeSize?: number;
    sortBy?: "xAxis" | "yAxis";
    direction?: "asc" | "desc";
    cumulative?: boolean;
    limit?: number;
  };
  yAxis: { aggregation: AggregationId; propertyId?: string };
  groupBy?: { propertyId: string; stacked?: boolean } | null;
  orientation?: "vertical" | "horizontal";
  colorScheme?: string;
  showDataLabels?: boolean;
  showLegend?: boolean;
  height?: "small" | "medium" | "large";
  gridLines?: boolean;
  smoothLines?: boolean;
  compareToPrevious?: boolean;
};

export type MapOptions = TableOptions & {
  placeProperty?: string;
  colorProperty?: string | null;
  mapView?: { lat: number; lng: number; zoom: number };
};

export type FeedOptions = TableOptions & {
  feedTime?: "created" | "edited";
  showPageContent?: boolean;
};

export type FormOptions = TableOptions;

export type DashboardWidgetKind = "chart" | "number" | "view";
export type DashboardChartType = "bar" | "line" | "donut";
export type DashboardViewLayout = "table" | "list" | "board" | "gallery" | "calendar";

export type DashboardChart = Omit<
  ChartOptions,
  keyof TableOptions | "chartType" | "compareToPrevious"
> & { chartType: DashboardChartType };

export type DashboardNumber = {
  aggregation: AggregationId;
  propertyId?: string;
  compare?: "none" | "total";
};

export type DashboardMiniView = {
  layout: DashboardViewLayout;
  visibleProperties?: string[] | null;
  options?: ViewOptions;
};

export type DashboardWidget = {
  id: string;
  kind: DashboardWidgetKind;
  title?: string;
  sourceId: string;
  filter?: FilterGroup | null;
  sorts?: SortSpec[];
  group?: GroupSpec | null;
  chart?: DashboardChart;
  number?: DashboardNumber;
  view?: DashboardMiniView;
  /** Twelfths of the row. */
  width?: number;
};

export type DashboardRow = { id: string; widgets: DashboardWidget[] };

export type DashboardOptions = {
  rows: DashboardRow[];
  refresh?: "open" | "minute" | "five_minutes";
};

export type RepeatConfig = {
  enabled: boolean;
  frequency: "daily" | "weekly" | "monthly";
  weekday?: number;
  monthday?: number;
  hour: number;
  templateId: string;
  lastRunAt?: string;
};

export type ViewOptions = Partial<
  TableOptions &
    BoardOptions &
    GalleryOptions &
    CalendarOptions &
    TimelineOptions &
    ChartOptions &
    MapOptions &
    FeedOptions &
    FormOptions
> & {
  ownerBlock?: string;
  sidebar?: boolean;
  dashboard?: DashboardOptions;
  /** Mail: this view is one of the mailbox's fixed folders (inbox, sent, trash…). */
  mailFolder?: string;
  /** Mail: fold a conversation's emails into one line (default on). */
  mailThreads?: boolean;
  /** Mail: split an ungrouped, date-sorted list into Today, Yesterday, months… (default on). */
  mailSections?: boolean;
  /** Mail: date sections folded away (an ungrouped view's Today / Yesterday / months). */
  mailCollapsed?: string[];
};

export type PropertyDTO = {
  id: string;
  databaseId: string;
  name: string;
  type: PropertyTypeId;
  description?: string | null;
  config: Record<string, any>;
  sortIndex: number;
  hiddenByDefault: boolean;
  width?: number | null;
  options?: SelectOptionDTO[];
};

export type SelectOptionDTO = {
  id: string;
  name: string;
  color: string;
  sortIndex: number;
  group?: string | null;
};

export type StatusGroup = { id: string; name: string; color: string };

export const defaultStatusGroups: StatusGroup[] = [
  { id: "todo", name: "To-do", color: "gray" },
  { id: "in_progress", name: "In progress", color: "blue" },
  { id: "complete", name: "Complete", color: "green" },
];

export const statusGroupsOf = (config: Record<string, any> | undefined): StatusGroup[] => {
  const stored = config?.statusGroups;
  if (!Array.isArray(stored) || !stored.length) return defaultStatusGroups;
  return stored.filter(
    (g): g is StatusGroup => !!g && typeof g.id === "string" && typeof g.name === "string",
  );
};

export type ViewDTO = {
  id: string;
  databaseId: string;
  name: string;
  layout:
    | "table"
    | "board"
    | "gallery"
    | "list"
    | "calendar"
    | "timeline"
    | "chart"
    | "map"
    | "feed"
    | "form"
    | "dashboard";
  icon?: string | null;
  sortIndex: number;
  filter?: FilterGroup | null;
  sorts: SortSpec[];
  group?: GroupSpec | null;
  subGroup?: GroupSpec | null;
  visibleProperties?: string[] | null;
  options: ViewOptions;
  isDefault: boolean;
  locked: boolean;
  ownerBlockId?: string | null;
  containerId?: string | null;
};

export type RowDTO = {
  id: string;
  title: string;
  icon?: any;
  cover?: any;
  sortIndex: number;
  createdAt: string;
  createdBy?: string | null;
  lastEditedAt?: string | null;
  lastEditedBy?: string | null;
  archived: boolean;
  isTemplate?: boolean;
  values: Record<string, any>;
  /**
   * The row is restricted to people added to it (docs/permissions.md). A non-member only ever
   * gets a `comment` row: they can read it, comment and suggest, but not change it.
   */
  restricted?: { mode: "hidden" | "comment"; member: boolean; people: number };
};

export type GroupResult = {
  key: string;
  label: string;
  color?: string;
  count: number;
  aggregations?: Record<string, unknown>;
  rows?: RowDTO[];
  subGroups?: GroupResult[];
  nextCursor?: string | null;
};

export type DateWindow = {
  propertyId: string;
  endPropertyId?: string | null;
  from: string;
  to: string;
};

export type QueryResult = {
  rows: RowDTO[];
  groups?: GroupResult[];
  hiddenGroups?: GroupResult[];
  aggregations?: Record<string, unknown>;
  nextCursor?: string | null;
  total: number;
};

export type DataSourceOrigin = "self" | "child" | "linked";

export type DataSourceDTO = {
  id: string;
  title: string;
  icon?: any;
  origin: DataSourceOrigin;
  accessible: boolean;
  canEdit: boolean;
  titlePropertyId: string;
  locked: boolean;
  properties: PropertyDTO[];
};

export type DatabaseDTO = {
  pageId: string;
  title: string;
  icon?: any;
  cover?: any;
  description?: any[] | null;
  isInline: boolean;
  titlePropertyId: string;
  locked: boolean;
  properties: PropertyDTO[];
  views: ViewDTO[];
  sources?: DataSourceDTO[];
  containerId?: string;
  defaultTemplateId?: string | null;
  rowLayout?: import("./row-layout").StoredRowLayout | null;
};
