import type { DashboardOptions, DashboardWidget, PropertyDTO } from "@/database/types";
import {
  MAX_ROWS,
  MAX_WIDGETS,
  balanceWidths,
  cleanFilter,
  convertWidget,
  createWidget,
  dashboardOf,
  duplicateWidget,
  insertWidget,
  moveWidget,
  nudgeWidget,
  parseDashboard,
  removeWidget,
  resizeAt,
  setWidgetWidth,
  starterDashboard,
  starterWidgets,
  trustDashboard,
  widgetDisplayTitle,
  widgetQuery,
  widgetQueryKey,
  zWidgetBatch,
} from "@/database/views/dashboard/config";
import { describeFilter, formatFigure, shareOf } from "@/database/views/dashboard/format";
import {
  applyViewPatch,
  pickViewOptions,
  virtualViewOf,
} from "@/database/views/dashboard/virtual-view";
import { describe, expect, it } from "vitest";

let seq = 0;
const id = () => `id${++seq}`;

const chartOf = (query: ReturnType<typeof widgetQuery>) => {
  if (query?.kind !== "chart") throw new Error("expected a chart query");
  return query.chart;
};

const prop = (
  p: Partial<PropertyDTO> & Pick<PropertyDTO, "id" | "type" | "name">,
): PropertyDTO => ({
  databaseId: "db",
  config: {},
  sortIndex: 0,
  hiddenByDefault: false,
  options: [],
  ...p,
});

const properties: PropertyDTO[] = [
  prop({ id: "title", name: "Name", type: "title" }),
  prop({
    id: "status",
    name: "Status",
    type: "status",
    options: [
      { id: "todo", name: "Backlog", color: "gray", sortIndex: 0, group: "todo" },
      { id: "doing", name: "Doing", color: "blue", sortIndex: 1, group: "in_progress" },
      { id: "done", name: "Done", color: "green", sortIndex: 2, group: "complete" },
    ],
  }),
  prop({ id: "tags", name: "Tags", type: "multi_select" }),
  prop({ id: "effort", name: "Effort", type: "number" }),
  prop({ id: "due", name: "Due", type: "date" }),
  prop({ id: "created", name: "Created", type: "created_time" }),
];
const source = { id: "db", title: "Art tasks", properties };

const numberWidget = (over: Partial<DashboardWidget> = {}): DashboardWidget => ({
  id: id(),
  kind: "number",
  sourceId: "db",
  number: { aggregation: "count_all" },
  ...over,
});

const dashboard = (...rows: DashboardWidget[][]): DashboardOptions => ({
  rows: rows.map((widgets) => ({ id: id(), widgets: balanceWidths(widgets) })),
});

describe("dashboard config validation", () => {
  it("accepts a well-formed dashboard and balances widths that do not add up", () => {
    const parsed = parseDashboard({
      rows: [
        {
          id: "r1",
          widgets: [
            { ...numberWidget({ id: "a" }), width: 9 },
            { ...numberWidget({ id: "b" }), width: 9 },
          ],
        },
        { id: "r2", widgets: [] },
      ],
    });
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]!.widgets.map((w) => w.width)).toEqual([6, 6]);
  });

  it("keeps widths that already fill the row", () => {
    const parsed = parseDashboard({
      rows: [
        {
          id: "r1",
          widgets: [
            { ...numberWidget({ id: "a" }), width: 8 },
            { ...numberWidget({ id: "b" }), width: 4 },
          ],
        },
      ],
    });
    expect(parsed.rows[0]!.widgets.map((w) => w.width)).toEqual([8, 4]);
  });

  it("rejects more than four widgets in a row", () => {
    const widgets = Array.from({ length: 5 }, (_, i) => numberWidget({ id: `w${i}` }));
    expect(() => parseDashboard({ rows: [{ id: "r", widgets }] })).toThrow();
  });

  it(`rejects more than ${MAX_WIDGETS} widgets in total`, () => {
    const rows = Array.from({ length: 7 }, (_, r) => ({
      id: `r${r}`,
      widgets: Array.from({ length: 4 }, (_, i) => numberWidget({ id: `w${r}-${i}` })),
    }));
    expect(() => parseDashboard({ rows })).toThrow(/at most/);
  });

  it("rejects duplicate ids, unknown kinds and a widget missing its settings", () => {
    expect(() =>
      parseDashboard({
        rows: [{ id: "r", widgets: [numberWidget({ id: "x" }), numberWidget({ id: "x" })] }],
      }),
    ).toThrow(/unique/);
    expect(() =>
      parseDashboard({ rows: [{ id: "r", widgets: [{ ...numberWidget(), kind: "pie" }] }] }),
    ).toThrow();
    expect(() =>
      parseDashboard({
        rows: [{ id: "r", widgets: [{ id: "c", kind: "chart", sourceId: "db" }] }],
      }),
    ).toThrow(/chart settings/);
  });

  it("caps titles and strips unknown keys", () => {
    expect(() =>
      parseDashboard({ rows: [{ id: "r", widgets: [numberWidget({ title: "x".repeat(121) })] }] }),
    ).toThrow();
    const parsed = parseDashboard({
      rows: [{ id: "r", widgets: [{ ...numberWidget({ id: "n" }), secret: "drop me" }] }],
    });
    expect(parsed.rows[0]!.widgets[0]).not.toHaveProperty("secret");
  });

  it("rejects oversized mini view options", () => {
    const widget = createWidget("table", source, id);
    widget.view!.options = {
      columnWidths: Object.fromEntries(Array.from({ length: 900 }, (_, i) => [`p${i}`, 120])),
    };
    expect(() => parseDashboard({ rows: [{ id: "r", widgets: [widget] }] })).toThrow(/too large/);
  });

  it("reads a damaged dashboard leniently, dropping only the broken widget", () => {
    const good = numberWidget({ id: "good" });
    const read = dashboardOf({
      dashboard: {
        rows: [{ id: "r", widgets: [good, { id: "bad", kind: "chart", sourceId: "db" } as any] }],
      },
    });
    expect(read.rows[0]!.widgets.map((w) => w.id)).toEqual(["good"]);
    expect(read.rows[0]!.widgets[0]!.width).toBe(12);
    expect(dashboardOf({})).toEqual({ rows: [] });
    expect(dashboardOf({ dashboard: "nope" as any })).toEqual({ rows: [] });
  });

  it("returns a dashboard this client built without re-validating it", () => {
    const built = trustDashboard(dashboard([numberWidget()]));
    expect(dashboardOf({ dashboard: built })).toBe(built);
  });

  it("validates a widget query batch", () => {
    const query = widgetQuery(numberWidget())!;
    expect(zWidgetBatch.safeParse({ queries: [query] }).success).toBe(true);
    expect(zWidgetBatch.safeParse({ queries: [] }).success).toBe(false);
    expect(zWidgetBatch.safeParse({ queries: Array(13).fill(query) }).success).toBe(false);
  });
});

describe("dashboard layout operations", () => {
  it("adds a widget to a row and rebalances it, or starts a row when it is full", () => {
    const start = dashboard([numberWidget({ id: "a" })]);
    const rowId = start.rows[0]!.id;
    const two = insertWidget(start, numberWidget({ id: "b" }), { rowId, index: 1 }, id);
    expect(two.rows[0]!.widgets.map((w) => [w.id, w.width])).toEqual([
      ["a", 6],
      ["b", 6],
    ]);
    let full = two;
    for (const extra of ["c", "d"])
      full = insertWidget(full, numberWidget({ id: extra }), { rowId, index: 9 }, id);
    expect(full.rows[0]!.widgets.map((w) => w.width)).toEqual([3, 3, 3, 3]);
    const overflow = insertWidget(full, numberWidget({ id: "e" }), { rowId, index: 0 }, id);
    expect(overflow.rows.map((r) => r.widgets.map((w) => w.id))).toEqual([
      ["a", "b", "c", "d"],
      ["e"],
    ]);
  });

  it("refuses to add past the widget limit or a duplicate id", () => {
    const rows = Array.from({ length: 6 }, (_, r) =>
      Array.from({ length: 4 }, (_, i) => numberWidget({ id: `w${r}${i}` })),
    );
    const full = dashboard(...rows);
    expect(insertWidget(full, numberWidget(), { newRowAt: 0 }, id)).toBe(full);
    const one = dashboard([numberWidget({ id: "a" })]);
    expect(insertWidget(one, numberWidget({ id: "a" }), { newRowAt: 0 }, id)).toBe(one);
  });

  it("removes a widget and drops the row it leaves empty", () => {
    const start = dashboard(
      [numberWidget({ id: "a" }), numberWidget({ id: "b" })],
      [numberWidget({ id: "c" })],
    );
    const fewer = removeWidget(start, "b");
    expect(fewer.rows[0]!.widgets.map((w) => [w.id, w.width])).toEqual([["a", 12]]);
    expect(removeWidget(fewer, "c").rows).toHaveLength(1);
  });

  it("duplicates next to the original, or below when the row is full", () => {
    const start = dashboard([numberWidget({ id: "a", title: "Done" })]);
    const { dashboard: next, id: copy } = duplicateWidget(start, "a", id);
    expect(next.rows[0]!.widgets.map((w) => w.title)).toEqual(["Done", "Done (copy)"]);
    expect(copy).toBe(next.rows[0]!.widgets[1]!.id);
    const full = dashboard(["a", "b", "c", "d"].map((w) => numberWidget({ id: w })));
    const below = duplicateWidget(full, "b", id).dashboard;
    expect(below.rows).toHaveLength(2);
    expect(below.rows[1]!.widgets).toHaveLength(1);
  });

  it("reorders within a row keeping widths, and rebalances rows a widget moves between", () => {
    const start: DashboardOptions = {
      rows: [
        {
          id: "r1",
          widgets: [
            { ...numberWidget({ id: "a" }), width: 8 },
            { ...numberWidget({ id: "b" }), width: 4 },
          ],
        },
        { id: "r2", widgets: [{ ...numberWidget({ id: "c" }), width: 12 }] },
      ],
    };
    const swapped = moveWidget(start, "a", { rowId: "r1", index: 1 }, id);
    expect(swapped.rows[0]!.widgets.map((w) => [w.id, w.width])).toEqual([
      ["b", 4],
      ["a", 8],
    ]);
    const across = moveWidget(start, "b", { rowId: "r2", index: 0 }, id);
    expect(across.rows.map((r) => r.widgets.map((w) => [w.id, w.width]))).toEqual([
      [["a", 12]],
      [
        ["b", 6],
        ["c", 6],
      ],
    ]);
  });

  it("moves a widget into a new row, accounting for the row it empties", () => {
    const start = dashboard(
      [numberWidget({ id: "a" })],
      [numberWidget({ id: "b" })],
      [numberWidget({ id: "c" })],
    );
    const down = moveWidget(start, "a", { newRowAt: 3 }, id);
    expect(down.rows.map((r) => r.widgets[0]!.id)).toEqual(["b", "c", "a"]);
    expect(moveWidget(start, "a", { newRowAt: 1 }, id)).toBe(start);
    const pair = dashboard([numberWidget({ id: "x" }), numberWidget({ id: "y" })]);
    const split = moveWidget(pair, "y", { newRowAt: 0 }, id);
    expect(split.rows.map((r) => r.widgets.map((w) => [w.id, w.width]))).toEqual([
      [["y", 12]],
      [["x", 12]],
    ]);
  });

  it("keeps an emptied row while dragging when asked to", () => {
    const start = dashboard([numberWidget({ id: "a" })], [numberWidget({ id: "b" })]);
    const target = start.rows[1]!.id;
    const kept = moveWidget(start, "a", { rowId: target, index: 0 }, id, { keepEmptyRows: true });
    expect(kept.rows.map((r) => r.widgets.length)).toEqual([0, 2]);
  });

  it("won't move a widget into a full row", () => {
    const start = dashboard(
      ["a", "b", "c", "d"].map((w) => numberWidget({ id: w })),
      [numberWidget({ id: "e" })],
    );
    expect(moveWidget(start, "e", { rowId: start.rows[0]!.id, index: 0 }, id)).toBe(start);
  });

  it("resizes neighbours without letting either drop below the minimum", () => {
    const row = dashboard([numberWidget({ id: "a" }), numberWidget({ id: "b" })]).rows[0]!;
    expect(resizeAt(row, 0, 2).widgets.map((w) => w.width)).toEqual([8, 4]);
    expect(resizeAt(row, 0, 10).widgets.map((w) => w.width)).toEqual([10, 2]);
    expect(resizeAt(row, 0, -10).widgets.map((w) => w.width)).toEqual([2, 10]);
    expect(resizeAt(row, 1, 3)).toBe(row);
  });

  it("nudges a widget along its row and between rows without dragging", () => {
    const start = dashboard(
      [numberWidget({ id: "a" }), numberWidget({ id: "b" })],
      [numberWidget({ id: "c" })],
    );
    const ids = (d: DashboardOptions) => d.rows.map((r) => r.widgets.map((w) => w.id));
    expect(ids(nudgeWidget(start, "a", "right", id))).toEqual([["b", "a"], ["c"]]);
    expect(nudgeWidget(start, "a", "left", id)).toBe(start);
    expect(nudgeWidget(start, "b", "right", id)).toBe(start);
    // Sharing a row, up and down first give the widget a row of its own.
    expect(ids(nudgeWidget(start, "b", "up", id))).toEqual([["b"], ["a"], ["c"]]);
    expect(ids(nudgeWidget(start, "a", "down", id))).toEqual([["b"], ["a"], ["c"]]);
    // Alone, it joins the next row over: at the end going up, at the start going down.
    expect(ids(nudgeWidget(start, "c", "up", id))).toEqual([["a", "b", "c"]]);
    expect(nudgeWidget(start, "c", "down", id)).toBe(start);
    const lone = dashboard([numberWidget({ id: "x" })], [numberWidget({ id: "y" })]);
    expect(ids(nudgeWidget(lone, "x", "down", id))).toEqual([["x", "y"]]);
    expect(nudgeWidget(lone, "x", "up", id)).toBe(lone);
  });

  it("passes a full row when nudging a lone widget past it", () => {
    const start = dashboard(
      [numberWidget({ id: "e" })],
      ["a", "b", "c", "d"].map((w) => numberWidget({ id: w })),
    );
    const down = nudgeWidget(start, "e", "down", id);
    expect(down.rows.map((r) => r.widgets.map((w) => w.id))).toEqual([["a", "b", "c", "d"], ["e"]]);
    const back = nudgeWidget(down, "e", "up", id);
    expect(back.rows.map((r) => r.widgets.map((w) => w.id))).toEqual([["e"], ["a", "b", "c", "d"]]);
  });

  it("never drops a widget when there is no room for another row", () => {
    const rows = Array.from({ length: MAX_ROWS }, (_, r) => [numberWidget({ id: `r${r}` })]);
    rows[0]!.push(numberWidget({ id: "extra" }));
    const full = dashboard(...rows);
    expect(nudgeWidget(full, "extra", "down", id)).toBe(full);
    expect(moveWidget(full, "extra", { newRowAt: 3 }, id)).toBe(full);
  });

  it("sets a widget's width from a menu, sharing the rest of the row", () => {
    const pair = dashboard([numberWidget({ id: "a" }), numberWidget({ id: "b" })]).rows[0]!;
    expect(setWidgetWidth(pair, 0, 8).widgets.map((w) => w.width)).toEqual([8, 4]);
    expect(setWidgetWidth(pair, 1, 12).widgets.map((w) => w.width)).toEqual([2, 10]);
    const three = dashboard(["a", "b", "c"].map((w) => numberWidget({ id: w }))).rows[0]!;
    const wide = setWidgetWidth(three, 1, 6).widgets.map((w) => w.width);
    expect(wide).toEqual([3, 6, 3]);
    const narrow = setWidgetWidth(three, 0, 2).widgets.map((w) => w.width);
    expect(narrow.reduce<number>((sum, w) => sum + (w ?? 0), 0)).toBe(12);
    expect(narrow[0]).toBe(2);
    expect(Math.min(...(narrow as number[]))).toBeGreaterThanOrEqual(2);
    const solo = dashboard([numberWidget({ id: "z" })]).rows[0]!;
    expect(setWidgetWidth(solo, 0, 6).widgets[0]!.width).toBe(12);
  });
});

describe("widget query building", () => {
  it("drops display-only chart settings so toggling them never refetches", () => {
    const widget = createWidget("bar", source, id);
    const query = widgetQuery(widget);
    const styled = widgetQuery({
      ...widget,
      title: "Renamed",
      chart: {
        ...widget.chart!,
        showLegend: !widget.chart!.showLegend,
        showDataLabels: true,
        height: "large",
        orientation: "horizontal",
        chartType: "line",
        groupBy: widget.chart!.groupBy,
      },
    });
    expect(widgetQueryKey("c", query!)).toBe(widgetQueryKey("c", styled!));
    expect(query).toMatchObject({ kind: "chart", sourceId: "db", filter: null });
    expect(chartOf(query).xAxis.propertyId).toBe("status");
  });

  it("changes key when the data a widget needs changes", () => {
    const widget = createWidget("bar", source, id);
    const base = widgetQueryKey("c", widgetQuery(widget)!);
    const filtered = widgetQueryKey(
      "c",
      widgetQuery({
        ...widget,
        filter: { op: "and", conditions: [{ property: "status", operator: "is", value: "done" }] },
      })!,
    );
    const summed = widgetQueryKey(
      "c",
      widgetQuery({
        ...widget,
        chart: { ...widget.chart!, yAxis: { aggregation: "sum", propertyId: "effort" } },
      })!,
    );
    expect(new Set([base, filtered, summed]).size).toBe(3);
    expect(widgetQueryKey("other", widgetQuery(widget)!)).not.toBe(base);
  });

  it("ignores series grouping for donuts and the property of a plain count", () => {
    const widget = createWidget("donut", source, id);
    const grouped = widgetQuery({
      ...widget,
      chart: {
        ...widget.chart!,
        groupBy: { propertyId: "tags", stacked: true },
        yAxis: { aggregation: "count_all", propertyId: "effort" },
      },
    });
    expect(chartOf(grouped).groupBy).toBeNull();
    expect(chartOf(grouped).yAxis).toEqual({ aggregation: "count_all" });
    const bar = widgetQuery({
      ...createWidget("bar", source, id),
      chart: { ...widget.chart!, chartType: "bar", groupBy: { propertyId: "tags", stacked: true } },
    });
    expect(chartOf(bar).groupBy).toEqual({ propertyId: "tags" });
  });

  it("builds number queries, keeping the comparison only when asked", () => {
    expect(
      widgetQuery(numberWidget({ number: { aggregation: "count_all", propertyId: "effort" } })),
    ).toEqual({
      kind: "number",
      sourceId: "db",
      filter: null,
      number: { aggregation: "count_all" },
    });
    expect(
      widgetQuery(
        numberWidget({ number: { aggregation: "sum", propertyId: "effort", compare: "total" } }),
      ),
    ).toMatchObject({ number: { aggregation: "sum", propertyId: "effort", compare: "total" } });
  });

  it("has no aggregate query for an embedded view", () => {
    expect(widgetQuery(createWidget("table", source, id))).toBeNull();
  });

  it("prunes empty filters and empty groups", () => {
    expect(cleanFilter(null)).toBeNull();
    expect(cleanFilter({ op: "and", conditions: [] })).toBeNull();
    expect(cleanFilter({ op: "and", conditions: [{ op: "or", conditions: [] }] })).toBeNull();
    const kept = cleanFilter({
      op: "or",
      conditions: [
        { op: "and", conditions: [] },
        { property: "status", operator: "is", value: "done" },
      ],
    });
    expect(kept).toEqual({
      op: "or",
      conditions: [{ property: "status", operator: "is", value: "done" }],
    });
  });
});

describe("widget defaults", () => {
  it("picks sensible properties for each kind", () => {
    expect(createWidget("bar", source, id).chart!.xAxis.propertyId).toBe("status");
    const line = createWidget("line", source, id).chart!;
    expect(line.xAxis).toMatchObject({ propertyId: "due", bucket: "week" });
    expect(createWidget("board", source, id).group).toEqual({ propertyId: "status" });
    expect(createWidget("calendar", source, id).view!.options!.dateProperty).toBe("due");
    expect(createWidget("table", source, id).view!.options!.loadLimit).toBe(10);
  });

  it("suggests starter widgets from what the source has", () => {
    const groups = starterWidgets(source, id);
    const keys = groups.map((g) => g.map((s) => s.key));
    expect(keys).toEqual([["total", "done", "sum"], ["bar", "donut"], ["table"]]);
    const done = groups[0]![1]!.widget;
    expect(done.filter).toEqual({
      op: "and",
      conditions: [{ property: "status", operator: "is", value: "done" }],
    });
    expect(done.number).toEqual({ aggregation: "count_all", compare: "total" });
    expect(groups[2]![0]!.widget.sorts).toEqual([{ property: "created", direction: "desc" }]);
    const board = starterDashboard(source, id);
    expect(board.rows.map((r) => r.widgets.map((w) => w.width))).toEqual([[4, 4, 4], [6, 6], [12]]);
    expect(() => parseDashboard(board)).not.toThrow();
  });

  it("still suggests something for a bare database", () => {
    const bare = { id: "db", title: "Notes", properties: [properties[0]!] };
    expect(
      starterWidgets(bare, id)
        .flat()
        .map((s) => s.key),
    ).toEqual(["total", "table"]);
  });

  it("names unnamed widgets after what they measure", () => {
    expect(widgetDisplayTitle(createWidget("bar", source, id), source)).toBe("Count by Status");
    expect(
      widgetDisplayTitle(
        numberWidget({ number: { aggregation: "sum", propertyId: "effort" } }),
        source,
      ),
    ).toBe("Sum of Effort");
    expect(widgetDisplayTitle(createWidget("table", source, id), source)).toBe("Art tasks");
    expect(widgetDisplayTitle(numberWidget({ title: "  Shipped " }), source)).toBe("Shipped");
  });

  it("converts between types, keeping what still applies", () => {
    const bar = { ...createWidget("bar", source, id), title: "Mine", width: 6 };
    const donut = convertWidget(bar, "donut", source);
    expect(donut).toMatchObject({
      id: bar.id,
      title: "Mine",
      chart: { chartType: "donut", xAxis: bar.chart!.xAxis },
    });
    const horizontal = convertWidget(bar, "bar_horizontal", source);
    expect(horizontal.chart!.orientation).toBe("horizontal");
    const filtered = {
      ...bar,
      filter: {
        op: "and" as const,
        conditions: [{ property: "status", operator: "is", value: "done" }],
      },
    };
    const number = convertWidget(filtered, "number", source);
    expect(number).toMatchObject({ id: bar.id, kind: "number", width: 6, filter: filtered.filter });
    expect(number.chart).toBeUndefined();
    const table = createWidget("table", source, id);
    const board = convertWidget(
      { ...table, sorts: [{ property: "due", direction: "asc" }] },
      "board",
      source,
    );
    expect(board).toMatchObject({
      kind: "view",
      view: { layout: "board" },
      group: { propertyId: "status" },
    });
    expect(board.sorts).toEqual([{ property: "due", direction: "asc" }]);
  });
});

describe("mini views", () => {
  it("builds an in-memory view from the widget", () => {
    const widget = {
      ...createWidget("table", source, id),
      filter: { op: "and" as const, conditions: [] },
      sorts: [{ property: "due", direction: "desc" as const }],
    };
    const view = virtualViewOf(widget, "container");
    expect(view).toMatchObject({
      id: widget.id,
      databaseId: "db",
      layout: "table",
      filter: null,
      sorts: widget.sorts,
      containerId: "container",
    });
    expect(view.options.loadLimit).toBe(10);
    expect(virtualViewOf(widget, "container", true).options.loadLimit).toBe(50);
  });

  it("folds view changes back into the widget, keeping only known options", () => {
    const widget = createWidget("table", source, id);
    const next = applyViewPatch(widget, {
      options: { columnWidths: { title: 300 }, manualOrder: { x: ["1"] } },
      visibleProperties: ["title"],
      group: { propertyId: "status" },
      layout: "timeline",
    });
    expect(next.view!.options).toMatchObject({ columnWidths: { title: 300 }, loadLimit: 10 });
    expect(next.view!.options).not.toHaveProperty("manualOrder");
    expect(next.view!.visibleProperties).toEqual(["title"]);
    expect(next.view!.layout).toBe("table");
    expect(next.group).toEqual({ propertyId: "status" });
    expect(pickViewOptions({ wrap: true, chartType: "bar" })).toEqual({ wrap: true });
  });
});

describe("number formatting", () => {
  it("formats counts, sums and comparisons", () => {
    expect(formatFigure("count_all", 1234)).toBe("1,234");
    expect(formatFigure("count_all", 2_400_000)).toBe("2.4M");
    expect(formatFigure("sum", null)).toBe("—");
    expect(formatFigure("percent_checked", 0.25, properties[3])).toBe("25%");
    expect(shareOf(3, 12)).toBe(0.25);
    expect(shareOf(3, 0)).toBeNull();
    expect(shareOf(null, 12)).toBeNull();
  });

  it("describes a widget's filter in words", () => {
    const one = {
      op: "and" as const,
      conditions: [{ property: "status", operator: "is", value: "done" }],
    };
    expect(describeFilter(one, properties)).toBe("Status is Done");
    expect(
      describeFilter(
        { op: "and", conditions: [{ property: "due", operator: "is_empty" }] },
        properties,
      ),
    ).toBe("Due is empty");
    expect(
      describeFilter(
        { op: "and", conditions: [...one.conditions, { op: "or", conditions: one.conditions }] },
        properties,
      ),
    ).toBe("2 filters");
    expect(describeFilter(null, properties)).toBeNull();
  });
});
