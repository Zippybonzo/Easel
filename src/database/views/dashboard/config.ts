import { newId } from "@/lib/ids";
import { zFilterGroup, zGroup, zSort } from "@/lib/zod";
import { z } from "zod";
import { aggregationShortLabel } from "../../aggregate";
import { propertyType } from "../../properties/registry";
import {
  type AggregationId,
  type DashboardChart,
  type DashboardMiniView,
  type DashboardNumber,
  type DashboardOptions,
  type DashboardRow,
  type DashboardViewLayout,
  type DashboardWidget,
  type FilterCondition,
  type FilterGroup,
  type PropertyDTO,
  type ViewOptions,
  aggregationLabels,
  isGroup,
} from "../../types";

export const DASHBOARD_UNITS = 12;
export const MIN_WIDGET_UNITS = 2;
export const MAX_ROWS = 12;
export const MAX_WIDGETS_PER_ROW = 4;
export const MAX_WIDGETS = 24;
export const MAX_TITLE = 120;
export const MAX_DASHBOARD_BYTES = 96_000;
const MAX_VIEW_OPTION_BYTES = 8_000;

export const dashboardViewLayouts = ["table", "list", "board", "gallery", "calendar"] as const;
export const dashboardChartTypes = ["bar", "line", "donut"] as const;

const aggregationIds = Object.keys(aggregationLabels) as [AggregationId, ...AggregationId[]];
const zAggregation = z.enum(aggregationIds);
const zKey = z.string().min(1).max(64);

export const zDashboardChart = z.object({
  chartType: z.enum(dashboardChartTypes),
  orientation: z.enum(["vertical", "horizontal"]).optional(),
  xAxis: z.object({
    propertyId: z.string().max(64),
    bucket: z
      .enum(["exact", "alphabetical", "relative", "day", "week", "month", "year", "range"])
      .optional(),
    rangeSize: z.number().positive().max(1e12).optional(),
    sortBy: z.enum(["xAxis", "yAxis"]).optional(),
    direction: z.enum(["asc", "desc"]).optional(),
    cumulative: z.boolean().optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }),
  yAxis: z.object({ aggregation: zAggregation, propertyId: zKey.optional() }),
  groupBy: z.object({ propertyId: zKey, stacked: z.boolean().optional() }).nullable().optional(),
  colorScheme: z.string().max(32).optional(),
  showDataLabels: z.boolean().optional(),
  showLegend: z.boolean().optional(),
  height: z.enum(["small", "medium", "large"]).optional(),
  gridLines: z.boolean().optional(),
  smoothLines: z.boolean().optional(),
});

export const zDashboardNumber = z.object({
  aggregation: zAggregation,
  propertyId: zKey.optional(),
  compare: z.enum(["none", "total"]).optional(),
});

const zMiniView = z.object({
  layout: z.enum(dashboardViewLayouts),
  visibleProperties: z.array(zKey).max(200).nullable().optional(),
  options: z
    .record(z.unknown())
    .optional()
    .refine(
      (options) => !options || JSON.stringify(options).length <= MAX_VIEW_OPTION_BYTES,
      "This widget’s view settings are too large",
    ),
});

export const zDashboardWidget = z
  .object({
    id: zKey,
    kind: z.enum(["chart", "number", "view"]),
    title: z.string().max(MAX_TITLE).optional(),
    sourceId: zKey,
    filter: zFilterGroup.nullable().optional(),
    sorts: z.array(zSort).max(20).optional(),
    group: zGroup.nullable().optional(),
    chart: zDashboardChart.optional(),
    number: zDashboardNumber.optional(),
    view: zMiniView.optional(),
    width: z.number().int().min(1).max(DASHBOARD_UNITS).optional(),
  })
  .superRefine((widget, ctx) => {
    if (!widget[widget.kind])
      ctx.addIssue({
        code: "custom",
        path: [widget.kind],
        message: `A ${widget.kind} widget needs its ${widget.kind} settings`,
      });
  });

const zDashboardRow = z.object({
  id: zKey,
  widgets: z.array(zDashboardWidget).max(MAX_WIDGETS_PER_ROW),
});

export const zDashboard = z
  .object({
    rows: z.array(zDashboardRow).max(MAX_ROWS),
    refresh: z.enum(["open", "minute", "five_minutes"]).optional(),
  })
  .superRefine((dashboard, ctx) => {
    const ids = new Set<string>();
    let count = 0;
    for (const row of dashboard.rows) {
      if (ids.has(row.id)) ctx.addIssue({ code: "custom", message: "Row ids must be unique" });
      ids.add(row.id);
      for (const widget of row.widgets) {
        count += 1;
        if (ids.has(widget.id))
          ctx.addIssue({ code: "custom", message: "Widget ids must be unique" });
        ids.add(widget.id);
      }
    }
    if (count > MAX_WIDGETS)
      ctx.addIssue({
        code: "custom",
        message: `A dashboard holds at most ${MAX_WIDGETS} widgets`,
      });
    if (JSON.stringify(dashboard).length > MAX_DASHBOARD_BYTES)
      ctx.addIssue({ code: "custom", message: "This dashboard is too large to save" });
  })
  .transform(
    (dashboard): DashboardOptions => ({
      ...dashboard,
      rows: (dashboard.rows as DashboardRow[])
        .filter((row) => row.widgets.length)
        .map(normalizeRow),
    }),
  );

export const parseDashboard = (input: unknown): DashboardOptions => zDashboard.parse(input);

export const MAX_WIDGET_BATCH = 12;

export const zWidgetQuery = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("chart"),
    sourceId: zKey,
    filter: zFilterGroup.nullable().optional(),
    chart: zDashboardChart.pick({ xAxis: true, yAxis: true, groupBy: true, colorScheme: true }),
  }),
  z.object({
    kind: z.literal("number"),
    sourceId: zKey,
    filter: zFilterGroup.nullable().optional(),
    number: zDashboardNumber,
  }),
]);

export const zWidgetBatch = z.object({
  queries: z.array(zWidgetQuery).min(1).max(MAX_WIDGET_BATCH),
  timezone: z.string().max(64).optional(),
});

export const sourceIdsOf = (dashboard: DashboardOptions): string[] => [
  ...new Set(dashboard.rows.flatMap((row) => row.widgets.map((w) => w.sourceId))),
];

const trusted = new WeakSet<object>();

/** Marks a dashboard this client built itself, so reading it back skips validation. */
export function trustDashboard(dashboard: DashboardOptions): DashboardOptions {
  trusted.add(dashboard);
  return dashboard;
}

export const compactDashboard = (dashboard: DashboardOptions): DashboardOptions => ({
  ...dashboard,
  rows: dashboard.rows.filter((row) => row.widgets.length).map(normalizeRow),
});

/** Reads a stored dashboard leniently: a widget that no longer validates is dropped, not the whole dashboard. */
export function dashboardOf(options: ViewOptions | null | undefined): DashboardOptions {
  const raw = options?.dashboard;
  if (raw && trusted.has(raw)) return raw;
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.rows)) return { rows: [] };
  const strict = zDashboard.safeParse(raw);
  if (strict.success) return strict.data;
  const rows: DashboardRow[] = [];
  for (const row of raw.rows.slice(0, MAX_ROWS)) {
    if (!row || typeof row.id !== "string" || !Array.isArray(row.widgets)) continue;
    const widgets = row.widgets
      .slice(0, MAX_WIDGETS_PER_ROW)
      .map((w) => zDashboardWidget.safeParse(w))
      .filter((r) => r.success)
      .map((r) => r.data as DashboardWidget);
    if (widgets.length) rows.push(normalizeRow({ id: row.id, widgets }));
  }
  return { rows, refresh: raw.refresh };
}

export const widgetCount = (dashboard: DashboardOptions) =>
  dashboard.rows.reduce((n, row) => n + row.widgets.length, 0);

export const canAddWidget = (dashboard: DashboardOptions) => widgetCount(dashboard) < MAX_WIDGETS;

export function balanceWidths(widgets: DashboardWidget[]): DashboardWidget[] {
  const n = widgets.length;
  if (!n) return widgets;
  const base = Math.floor(DASHBOARD_UNITS / n);
  const extra = DASHBOARD_UNITS - base * n;
  return widgets.map((w, i) => ({ ...w, width: base + (i < extra ? 1 : 0) }));
}

export function normalizeRow(row: DashboardRow): DashboardRow {
  const total = row.widgets.reduce((n, w) => n + (w.width ?? 0), 0);
  const fits = row.widgets.every((w) => (w.width ?? 0) >= MIN_WIDGET_UNITS);
  return total === DASHBOARD_UNITS && fits ? row : { ...row, widgets: balanceWidths(row.widgets) };
}

export function locateWidget(
  dashboard: DashboardOptions,
  widgetId: string,
): { rowIndex: number; index: number } | null {
  for (let rowIndex = 0; rowIndex < dashboard.rows.length; rowIndex++) {
    const index = dashboard.rows[rowIndex]!.widgets.findIndex((w) => w.id === widgetId);
    if (index >= 0) return { rowIndex, index };
  }
  return null;
}

export const findWidget = (dashboard: DashboardOptions, widgetId: string) => {
  const at = locateWidget(dashboard, widgetId);
  return at ? dashboard.rows[at.rowIndex]!.widgets[at.index]! : null;
};

export type DropTarget = { rowId: string; index: number } | { newRowAt: number };

export function insertWidget(
  dashboard: DashboardOptions,
  widget: DashboardWidget,
  target: DropTarget,
  makeId: () => string = newId,
): DashboardOptions {
  if (!canAddWidget(dashboard) || locateWidget(dashboard, widget.id)) return dashboard;
  return placeWidget(dashboard, widget, target, makeId);
}

function placeWidget(
  dashboard: DashboardOptions,
  widget: DashboardWidget,
  target: DropTarget,
  makeId: () => string,
): DashboardOptions {
  const rows = [...dashboard.rows];
  const fresh = (at: number) => {
    if (rows.length >= MAX_ROWS) return false;
    rows.splice(Math.max(0, Math.min(at, rows.length)), 0, {
      id: makeId(),
      widgets: [{ ...widget, width: DASHBOARD_UNITS }],
    });
    return true;
  };
  if ("newRowAt" in target) return fresh(target.newRowAt) ? { ...dashboard, rows } : dashboard;
  const rowIndex = rows.findIndex((r) => r.id === target.rowId);
  if (rowIndex < 0) return fresh(rows.length) ? { ...dashboard, rows } : dashboard;
  const row = rows[rowIndex]!;
  if (row.widgets.length >= MAX_WIDGETS_PER_ROW)
    return fresh(rowIndex + 1) ? { ...dashboard, rows } : dashboard;
  const widgets = [...row.widgets];
  widgets.splice(Math.max(0, Math.min(target.index, widgets.length)), 0, widget);
  rows[rowIndex] = { ...row, widgets: balanceWidths(widgets) };
  return { ...dashboard, rows };
}

export function removeWidget(dashboard: DashboardOptions, widgetId: string): DashboardOptions {
  const at = locateWidget(dashboard, widgetId);
  if (!at) return dashboard;
  const rows = dashboard.rows
    .map((row, i) =>
      i === at.rowIndex
        ? { ...row, widgets: balanceWidths(row.widgets.filter((w) => w.id !== widgetId)) }
        : row,
    )
    .filter((row) => row.widgets.length);
  return { ...dashboard, rows };
}

export function updateWidget(
  dashboard: DashboardOptions,
  widgetId: string,
  patch: Partial<DashboardWidget> | ((widget: DashboardWidget) => DashboardWidget),
): DashboardOptions {
  if (!locateWidget(dashboard, widgetId)) return dashboard;
  return {
    ...dashboard,
    rows: dashboard.rows.map((row) => ({
      ...row,
      widgets: row.widgets.map((w) =>
        w.id === widgetId ? (typeof patch === "function" ? patch(w) : { ...w, ...patch }) : w,
      ),
    })),
  };
}

export function duplicateWidget(
  dashboard: DashboardOptions,
  widgetId: string,
  makeId: () => string = newId,
): { dashboard: DashboardOptions; id: string | null } {
  const at = locateWidget(dashboard, widgetId);
  if (!at || !canAddWidget(dashboard)) return { dashboard, id: null };
  const row = dashboard.rows[at.rowIndex]!;
  const source = row.widgets[at.index]!;
  const copy: DashboardWidget = {
    ...structuredClone(source),
    id: makeId(),
    title: source.title ? `${source.title} (copy)`.slice(0, MAX_TITLE) : undefined,
  };
  const next = insertWidget(
    dashboard,
    copy,
    row.widgets.length < MAX_WIDGETS_PER_ROW
      ? { rowId: row.id, index: at.index + 1 }
      : { newRowAt: at.rowIndex + 1 },
    makeId,
  );
  return { dashboard: next, id: next === dashboard ? null : copy.id };
}

/** Moves a widget, keeping its width when it stays in its row and rebalancing rows it leaves or joins. */
export function moveWidget(
  dashboard: DashboardOptions,
  widgetId: string,
  target: DropTarget,
  makeId: () => string = newId,
  { keepEmptyRows = false }: { keepEmptyRows?: boolean } = {},
): DashboardOptions {
  const at = locateWidget(dashboard, widgetId);
  if (!at) return dashboard;
  const fromRow = dashboard.rows[at.rowIndex]!;
  const widget = fromRow.widgets[at.index]!;

  if ("rowId" in target && target.rowId === fromRow.id) {
    const widgets = fromRow.widgets.filter((w) => w.id !== widgetId);
    const index = Math.max(0, Math.min(target.index, widgets.length));
    if (index === at.index) return dashboard;
    widgets.splice(index, 0, widget);
    return {
      ...dashboard,
      rows: dashboard.rows.map((row, i) => (i === at.rowIndex ? { ...row, widgets } : row)),
    };
  }

  if ("rowId" in target) {
    const destination = dashboard.rows.find((r) => r.id === target.rowId);
    if (destination && destination.widgets.length >= MAX_WIDGETS_PER_ROW) return dashboard;
  }
  if ("newRowAt" in target && fromRow.widgets.length === 1) {
    const to = target.newRowAt > at.rowIndex ? target.newRowAt - 1 : target.newRowAt;
    if (to === at.rowIndex) return dashboard;
  }

  const removedRowGone = fromRow.widgets.length === 1 && !keepEmptyRows;
  const without: DashboardOptions = {
    ...dashboard,
    rows: dashboard.rows
      .map((row, i) =>
        i === at.rowIndex
          ? { ...row, widgets: balanceWidths(row.widgets.filter((w) => w.id !== widgetId)) }
          : row,
      )
      .filter((row) => keepEmptyRows || row.widgets.length),
  };
  const adjusted: DropTarget =
    "newRowAt" in target && removedRowGone && target.newRowAt > at.rowIndex
      ? { newRowAt: target.newRowAt - 1 }
      : target;
  const placed = placeWidget(without, widget, adjusted, makeId);
  // No room for a new row: leave the widget where it was rather than dropping it.
  return placed === without ? dashboard : placed;
}

export type NudgeDirection = "left" | "right" | "up" | "down";

/**
 * One step of the keyboard- and menu-friendly alternative to dragging a widget. Left and right
 * swap it with its neighbour; up and down first lift it onto a row of its own, then join the
 * next row over (or pass it when that row is full). Returns the same dashboard when the widget
 * cannot go that way, so callers can disable the control.
 */
export function nudgeWidget(
  dashboard: DashboardOptions,
  widgetId: string,
  direction: NudgeDirection,
  makeId: () => string = newId,
): DashboardOptions {
  const at = locateWidget(dashboard, widgetId);
  if (!at) return dashboard;
  const row = dashboard.rows[at.rowIndex]!;
  const alone = row.widgets.length === 1;
  if (direction === "left" || direction === "right") {
    const index = at.index + (direction === "left" ? -1 : 1);
    if (index < 0 || index >= row.widgets.length) return dashboard;
    return moveWidget(dashboard, widgetId, { rowId: row.id, index }, makeId);
  }
  const up = direction === "up";
  if (!alone)
    return moveWidget(dashboard, widgetId, { newRowAt: at.rowIndex + (up ? 0 : 1) }, makeId);
  const next = dashboard.rows[at.rowIndex + (up ? -1 : 1)];
  if (!next) return dashboard;
  if (next.widgets.length < MAX_WIDGETS_PER_ROW)
    return moveWidget(
      dashboard,
      widgetId,
      { rowId: next.id, index: up ? next.widgets.length : 0 },
      makeId,
    );
  return moveWidget(dashboard, widgetId, { newRowAt: at.rowIndex + (up ? -1 : 2) }, makeId);
}

/**
 * Sets one widget's width (in twelfths) by handing the difference to the rest of its row, in
 * proportion to their widths, without letting any drop below the minimum. The menu alternative
 * to dragging the resize handle.
 */
export function setWidgetWidth(row: DashboardRow, index: number, units: number): DashboardRow {
  const normal = normalizeRow(row);
  const count = normal.widgets.length;
  if (count < 2 || !normal.widgets[index]) return normal;
  const max = DASHBOARD_UNITS - MIN_WIDGET_UNITS * (count - 1);
  const width = Math.max(MIN_WIDGET_UNITS, Math.min(max, Math.round(units)));
  if (width === normal.widgets[index]!.width) return normal;
  const others = normal.widgets.flatMap((w, i) => (i === index ? [] : [i]));
  const spare = DASHBOARD_UNITS - width - MIN_WIDGET_UNITS * others.length;
  const weights = others.map((i) => normal.widgets[i]!.width!);
  const total = weights.reduce((sum, w) => sum + w, 0) || 1;
  const exact = weights.map((w) => (spare * w) / total);
  const shares = exact.map(Math.floor);
  let left = spare - shares.reduce((sum, s) => sum + s, 0);
  const byRemainder = exact
    .map((value, i) => ({ i, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest);
  for (const { i } of byRemainder) {
    if (left <= 0) break;
    shares[i]! += 1;
    left -= 1;
  }
  const widths = new Map(others.map((i, k) => [i, MIN_WIDGET_UNITS + shares[k]!]));
  return {
    ...normal,
    widgets: normal.widgets.map((w, i) => ({ ...w, width: i === index ? width : widths.get(i) })),
  };
}

export function resizeAt(row: DashboardRow, leftIndex: number, delta: number): DashboardRow {
  const left = row.widgets[leftIndex];
  const right = row.widgets[leftIndex + 1];
  if (!left || !right || !delta) return row;
  const normal = normalizeRow(row);
  const a = normal.widgets[leftIndex]!.width!;
  const b = normal.widgets[leftIndex + 1]!.width!;
  const shift = Math.max(MIN_WIDGET_UNITS - a, Math.min(b - MIN_WIDGET_UNITS, Math.round(delta)));
  if (!shift) return normal;
  return {
    ...normal,
    widgets: normal.widgets.map((w, i) =>
      i === leftIndex
        ? { ...w, width: a + shift }
        : i === leftIndex + 1
          ? { ...w, width: b - shift }
          : w,
    ),
  };
}

export function cleanFilter(filter: FilterGroup | null | undefined): FilterGroup | null {
  if (!filter?.conditions?.length) return null;
  const prune = (group: FilterGroup): FilterGroup => ({
    op: group.op ?? "and",
    conditions: group.conditions
      .map((c) => (isGroup(c) ? prune(c) : c))
      .filter((c) => !isGroup(c) || c.conditions.length),
  });
  const pruned = prune(filter);
  return pruned.conditions.length ? pruned : null;
}

export type ChartQuery = Pick<DashboardChart, "xAxis" | "yAxis" | "groupBy" | "colorScheme">;

export type WidgetQuery =
  | { kind: "chart"; sourceId: string; filter?: FilterGroup | null; chart: ChartQuery }
  | { kind: "number"; sourceId: string; filter?: FilterGroup | null; number: DashboardNumber };

/**
 * The part of a widget the server needs to compute it. Display-only settings (legend,
 * labels, chart type, stacking) are left out so toggling them never refetches.
 */
export function widgetQuery(widget: DashboardWidget): WidgetQuery | null {
  const filter = cleanFilter(widget.filter);
  if (widget.kind === "chart" && widget.chart) {
    const { xAxis, yAxis, groupBy, colorScheme, chartType } = widget.chart;
    const counting = yAxis.aggregation === "count_all";
    return {
      kind: "chart",
      sourceId: widget.sourceId,
      filter,
      chart: {
        xAxis: compact({
          propertyId: xAxis.propertyId,
          bucket: xAxis.bucket,
          rangeSize: xAxis.rangeSize,
          sortBy: xAxis.sortBy,
          direction: xAxis.direction,
          cumulative: xAxis.cumulative || undefined,
          limit: xAxis.limit,
        }) as ChartQuery["xAxis"],
        yAxis: counting
          ? { aggregation: "count_all" }
          : compact({ aggregation: yAxis.aggregation, propertyId: yAxis.propertyId }),
        groupBy:
          chartType !== "donut" && groupBy?.propertyId ? { propertyId: groupBy.propertyId } : null,
        colorScheme: colorScheme && colorScheme !== "default" ? colorScheme : undefined,
      },
    };
  }
  if (widget.kind === "number" && widget.number) {
    const { aggregation, propertyId, compare } = widget.number;
    return {
      kind: "number",
      sourceId: widget.sourceId,
      filter,
      number: compact({
        aggregation,
        propertyId: aggregation === "count_all" ? undefined : propertyId,
        compare: compare === "total" ? "total" : undefined,
      }) as DashboardNumber,
    };
  }
  return null;
}

const compact = <T extends Record<string, unknown>>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson((value as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(value ?? null);
}

export const widgetQueryKey = (containerId: string, query: WidgetQuery) =>
  `${containerId}|${stableJson(query)}`;

export const numberAggregations = (property: PropertyDTO | undefined): AggregationId[] =>
  property
    ? propertyType(property.type).aggregations.filter(
        (a) => !["none", "count_all", "show_original", "percent_per_group"].includes(a),
      )
    : [];

export const chartMeasureAggregations: AggregationId[] = [
  "count_all",
  "sum",
  "average",
  "median",
  "min",
  "max",
];

export const isNumericProperty = (p: PropertyDTO) =>
  ["number", "formula", "rollup"].includes(p.type);

export const chartableProperty = (p: PropertyDTO) =>
  !["button", "files", "rich_text", "place"].includes(p.type);

const SERIES_TYPES = ["select", "status", "multi_select", "person", "checkbox"];

export const seriesProperty = (p: PropertyDTO) => SERIES_TYPES.includes(p.type);

export type SourceLike = { id: string; title: string; properties: PropertyDTO[] };
type SchemaLike = { title?: string; properties: PropertyDTO[] };

export const asSource = (database: {
  pageId: string;
  title: string;
  properties: PropertyDTO[];
}): SourceLike => ({ id: database.pageId, title: database.title, properties: database.properties });

const firstOf = (props: PropertyDTO[], types: string[]) => {
  for (const type of types) {
    const found = props.find((p) => p.type === type);
    if (found) return found;
  }
  return undefined;
};

const dateProperty = (props: PropertyDTO[]) =>
  firstOf(props, ["date", "created_time", "last_edited_time"]);

export type WidgetPreset =
  | "bar"
  | "bar_horizontal"
  | "line"
  | "donut"
  | "number"
  | DashboardViewLayout;

export function chartDefaults(
  props: PropertyDTO[],
  chartType: DashboardChart["chartType"],
  horizontal = false,
): DashboardChart {
  const date = dateProperty(props);
  const category =
    chartType === "line"
      ? (date ?? firstOf(props, ["status", "select"]))
      : chartType === "donut"
        ? firstOf(props, ["status", "select", "multi_select", "person", "checkbox"])
        : firstOf(props, ["status", "select", "multi_select", "person", "checkbox", "date"]);
  const fallback = category ?? props.find((p) => p.type !== "title") ?? props[0];
  const isDate = !!fallback && ["date", "created_time", "last_edited_time"].includes(fallback.type);
  return {
    chartType,
    orientation: horizontal ? "horizontal" : "vertical",
    xAxis: {
      propertyId: fallback?.id ?? "",
      sortBy: "xAxis",
      direction: "asc",
      limit: 20,
      ...(isDate ? { bucket: "week" as const } : {}),
    },
    yAxis: { aggregation: "count_all" },
    groupBy: null,
    colorScheme: "default",
    showLegend: chartType === "donut",
    showDataLabels: false,
    gridLines: true,
    smoothLines: chartType === "line",
    height: "medium",
  };
}

export function miniViewDefaults(
  props: PropertyDTO[],
  layout: DashboardViewLayout,
): { view: DashboardMiniView; group: DashboardWidget["group"] } {
  const visible = props
    .filter((p) => !p.hiddenByDefault && p.type !== "button")
    .slice(0, layout === "table" ? 5 : 3)
    .map((p) => p.id);
  const options: ViewOptions = { loadLimit: layout === "calendar" ? 200 : 10, openAs: "side" };
  if (layout === "calendar") options.dateProperty = dateProperty(props)?.id;
  if (layout === "gallery") options.cardPreview = "none";
  const groupBy = layout === "board" ? firstOf(props, ["status", "select"]) : undefined;
  return {
    view: { layout, visibleProperties: visible, options },
    group: groupBy ? { propertyId: groupBy.id } : null,
  };
}

export function createWidget(
  preset: WidgetPreset,
  source: SourceLike,
  makeId: () => string = newId,
): DashboardWidget {
  const base = { id: makeId(), sourceId: source.id };
  const props = source.properties;
  switch (preset) {
    case "bar":
    case "bar_horizontal":
    case "line":
    case "donut":
      return {
        ...base,
        kind: "chart",
        chart: chartDefaults(
          props,
          preset === "bar_horizontal" ? "bar" : preset,
          preset === "bar_horizontal",
        ),
      };
    case "number":
      return { ...base, kind: "number", number: { aggregation: "count_all", compare: "none" } };
    default: {
      const { view, group } = miniViewDefaults(props, preset);
      return { ...base, kind: "view", view, group, sorts: [] };
    }
  }
}

export function presetOf(widget: DashboardWidget): WidgetPreset {
  if (widget.kind === "number") return "number";
  if (widget.kind === "view") return widget.view?.layout ?? "table";
  const chart = widget.chart;
  if (chart?.chartType === "bar")
    return chart.orientation === "horizontal" ? "bar_horizontal" : "bar";
  return chart?.chartType ?? "bar";
}

const presetKind = (preset: WidgetPreset): DashboardWidget["kind"] =>
  preset === "number"
    ? "number"
    : (dashboardViewLayouts as readonly string[]).includes(preset)
      ? "view"
      : "chart";

/** Changes a widget's type, keeping whatever still makes sense for the new one. */
export function convertWidget(
  widget: DashboardWidget,
  preset: WidgetPreset,
  source: SchemaLike,
): DashboardWidget {
  const kind = presetKind(preset);
  const keep = {
    id: widget.id,
    title: widget.title,
    width: widget.width,
    sourceId: widget.sourceId,
  };
  if (kind === "chart" && widget.kind === "chart" && widget.chart) {
    const chartType = preset === "bar_horizontal" ? "bar" : (preset as DashboardChart["chartType"]);
    return {
      ...widget,
      chart: {
        ...widget.chart,
        chartType,
        orientation: preset === "bar_horizontal" ? "horizontal" : "vertical",
        smoothLines:
          chartType === "line" ? (widget.chart.smoothLines ?? true) : widget.chart.smoothLines,
      },
    };
  }
  if (kind === "view" && widget.kind === "view" && widget.view) {
    const layout = preset as DashboardViewLayout;
    const defaults = miniViewDefaults(source.properties, layout);
    const options = { ...widget.view.options };
    if (layout === "calendar" && !options.dateProperty)
      options.dateProperty = defaults.view.options?.dateProperty;
    return {
      ...widget,
      group: layout === "board" ? (widget.group ?? defaults.group) : widget.group,
      view: { ...widget.view, layout, options },
    };
  }
  const fresh = createWidget(preset, {
    id: widget.sourceId,
    title: source.title ?? "",
    properties: source.properties,
  });
  return { ...fresh, ...keep, filter: widget.filter, kind };
}

/** Points a widget at another data source; its settings start over because the properties differ. */
export function retargetWidget(widget: DashboardWidget, source: SourceLike): DashboardWidget {
  const fresh = createWidget(presetOf(widget), source);
  return { ...fresh, id: widget.id, title: widget.title, width: widget.width };
}

export type StarterWidget = { key: string; widget: DashboardWidget; description: string };

/** A sensible first set of widgets for a fresh dashboard, built from what the source actually has. */
export function starterWidgets(
  source: SourceLike,
  makeId: () => string = newId,
): StarterWidget[][] {
  const props = source.properties;
  const status = props.find((p) => p.type === "status");
  const select = props.find((p) => p.type === "select");
  const doneOption =
    status?.options?.find((o) => o.group === "complete") ??
    status?.options?.[status.options.length - 1];
  const checkbox = props.find((p) => p.type === "checkbox");
  const number = props.find((p) => p.type === "number");
  const multi =
    props.find((p) => p.type === "multi_select") ?? props.find((p) => p.type === "person");
  const date = dateProperty(props);
  const created = props.find((p) => p.type === "created_time");
  const id = makeId;

  const numbers: StarterWidget[] = [
    {
      key: "total",
      description: "How many rows there are",
      widget: {
        id: id(),
        kind: "number",
        title: "Total",
        sourceId: source.id,
        number: { aggregation: "count_all", compare: "none" },
      },
    },
  ];
  const doneFilter: FilterCondition | null =
    status && doneOption
      ? { property: status.id, operator: "is", value: doneOption.id }
      : checkbox
        ? { property: checkbox.id, operator: "is", value: true }
        : null;
  if (doneFilter)
    numbers.push({
      key: "done",
      description: status
        ? `Rows where ${status.name} is ${doneOption?.name}`
        : `Rows where ${checkbox?.name} is checked`,
      widget: {
        id: id(),
        kind: "number",
        title: status ? (doneOption?.name ?? "Done") : (checkbox?.name ?? "Done"),
        sourceId: source.id,
        filter: { op: "and", conditions: [doneFilter] },
        number: { aggregation: "count_all", compare: "total" },
      },
    });
  if (number)
    numbers.push({
      key: "sum",
      description: `The sum of ${number.name}`,
      widget: {
        id: id(),
        kind: "number",
        title: `Total ${number.name}`,
        sourceId: source.id,
        number: { aggregation: "sum", propertyId: number.id, compare: "none" },
      },
    });

  const charts: StarterWidget[] = [];
  const category = status ?? select;
  if (category)
    charts.push({
      key: "bar",
      description: `Rows by ${category.name}`,
      widget: {
        id: id(),
        kind: "chart",
        sourceId: source.id,
        chart: {
          ...chartDefaults(props, "bar"),
          xAxis: { propertyId: category.id, sortBy: "xAxis", direction: "asc", limit: 20 },
        },
      },
    });
  if (multi && multi.id !== category?.id)
    charts.push({
      key: "donut",
      description: `Share of rows by ${multi.name}`,
      widget: {
        id: id(),
        kind: "chart",
        sourceId: source.id,
        chart: {
          ...chartDefaults(props, "donut"),
          xAxis: { propertyId: multi.id, sortBy: "yAxis", direction: "desc", limit: 12 },
        },
      },
    });
  else if (date)
    charts.push({
      key: "line",
      description: `Rows over time by ${date.name}`,
      widget: { id: id(), kind: "chart", sourceId: source.id, chart: chartDefaults(props, "line") },
    });

  const table = createWidget("table", source, id);
  const views: StarterWidget[] = [
    {
      key: "table",
      description: created ? "The newest rows" : "A compact table of rows",
      widget: {
        ...table,
        title: created ? "Recently added" : undefined,
        sorts: created ? [{ property: created.id, direction: "desc" }] : [],
        view: { ...table.view!, options: { ...table.view!.options, loadLimit: 5 } },
      },
    },
  ];
  return [numbers, charts, views].filter((group) => group.length);
}

export function starterDashboard(
  source: SourceLike,
  makeId: () => string = newId,
): DashboardOptions {
  return {
    rows: starterWidgets(source, makeId).map((group) =>
      normalizeRow({ id: makeId(), widgets: group.map((s) => s.widget) }),
    ),
  };
}

const measureName = (aggregation: AggregationId, property?: PropertyDTO) => {
  if (aggregation === "count_all" || !property) return "Count";
  const label = aggregationShortLabel[aggregation] ?? aggregationLabels[aggregation];
  return `${label} of ${property.name}`;
};

/** The title a widget shows when nobody has named it. */
export function widgetDisplayTitle(widget: DashboardWidget, source?: SchemaLike | null): string {
  if (widget.title?.trim()) return widget.title.trim();
  const props = source?.properties ?? [];
  const prop = (id?: string) => (id ? props.find((p) => p.id === id) : undefined);
  if (widget.kind === "chart" && widget.chart) {
    const x = prop(widget.chart.xAxis.propertyId);
    const measure = measureName(
      widget.chart.yAxis.aggregation,
      prop(widget.chart.yAxis.propertyId),
    );
    return x ? `${measure} by ${x.name}` : measure;
  }
  if (widget.kind === "number" && widget.number)
    return measureName(widget.number.aggregation, prop(widget.number.propertyId));
  return source?.title || "Untitled";
}
