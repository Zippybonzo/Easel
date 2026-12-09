import { compileFilter, evaluateFilter } from "@/database/filters";
import { calendarDaysFromToday, resolveDateOperand } from "@/database/properties/_util";
import { formatDateValue } from "@/database/properties/date";
import { propertyType } from "@/database/properties/registry";
import { sortRows, sqlSortTerm } from "@/database/sorts";
import type { PropertyDTO, RowDTO } from "@/database/types";
import { eventSpan, layoutWeek, shiftedDate } from "@/database/views/calendar/spans";
import { sortCategories } from "@/server/db/queries/aggregate";
import { renamePropReference } from "@/server/formulas/rename";
import { describe, expect, it } from "vitest";

const prop = (over: Partial<PropertyDTO> & Pick<PropertyDTO, "id" | "type">): PropertyDTO => ({
  databaseId: "db",
  name: over.id,
  config: propertyType(over.type).defaultConfig(),
  sortIndex: 1,
  hiddenByDefault: false,
  ...over,
});

const row = (id: string, values: Record<string, unknown>, sortIndex = 1): RowDTO => ({
  id,
  title: id,
  sortIndex,
  createdAt: "",
  archived: false,
  values,
});

describe("filter tree compilation", () => {
  const props = new Map<string, PropertyDTO>([
    ["n", prop({ id: "n", type: "number" })],
    ["f", prop({ id: "f", type: "button" })],
  ]);
  const env = {
    properties: props,
    now: new Date("2026-06-15T12:00:00Z"),
    aliasFor: (id: string) => id,
  };

  it("keeps a fully compilable OR in SQL", () => {
    const out = compileFilter(
      {
        op: "or",
        conditions: [
          { property: "n", operator: "greater_than", value: 1 },
          { property: "n", operator: "less_than", value: 0 },
        ],
      },
      env,
    );
    expect(out.sql?.sql).toContain(" OR ");
    expect(out.residual).toBeNull();
  });

  it("evaluates a whole OR in JS when a child cannot be compiled", () => {
    const tree = {
      op: "or" as const,
      conditions: [
        { property: "n", operator: "greater_than", value: 1 },
        { property: "f", operator: "contains", value: "x" },
      ],
    };
    const out = compileFilter(tree, env);
    expect(out.sql).toBeNull();
    expect(out.residual).toEqual(tree);
    const noButton = {
      ...env,
      properties: new Map([...props, ["f", prop({ id: "f", type: "text" })]]),
    };
    expect(evaluateFilter(row("a", { n: 5 }), tree, noButton)).toBe(true);
  });

  it("pushes the compilable half of an AND into SQL and leaves the rest to JS", () => {
    const out = compileFilter(
      {
        op: "and",
        conditions: [
          { property: "n", operator: "greater_than", value: 1 },
          { property: "f", operator: "contains", value: "x" },
        ],
      },
      env,
    );
    expect(out.sql?.sql).toContain(">");
    expect(out.residual).toEqual({
      op: "and",
      conditions: [{ property: "f", operator: "contains", value: "x" }],
    });
  });
});

describe("relative dates", () => {
  it("compares calendar days, so earlier today is not yesterday", () => {
    const now = new Date("2026-06-15T18:00:00Z");
    expect(calendarDaysFromToday("2026-06-15T02:00:00.000Z", now, "UTC")).toBe(0);
    expect(calendarDaysFromToday("2026-06-14T23:00:00.000Z", now, "UTC")).toBe(-1);
    expect(
      formatDateValue(
        { start: "2026-06-15T02:00:00.000Z", hasTime: true },
        { dateFormat: "relative", timeFormat: "24" },
        { timezone: "UTC", now },
      ),
    ).toMatch(/^Today/);
  });

  it("uses the viewer timezone for the calendar day", () => {
    const now = new Date("2026-06-15T02:00:00Z");
    expect(calendarDaysFromToday("2026-06-14T23:00:00.000Z", now, "America/New_York")).toBe(0);
    expect(calendarDaysFromToday("2026-06-14T23:00:00.000Z", now, "UTC")).toBe(-1);
  });

  it("starts this_week on the configured day", () => {
    const wednesday = new Date("2026-06-17T12:00:00Z");
    const monday = resolveDateOperand({ kind: "this_week" }, wednesday, { weekStart: 1 }) as any;
    const sunday = resolveDateOperand({ kind: "this_week" }, wednesday, { weekStart: 0 }) as any;
    expect(monday.start.toISOString()).toBe("2026-06-15T00:00:00.000Z");
    expect(sunday.start.toISOString()).toBe("2026-06-14T00:00:00.000Z");
  });

  it("treats today as a local day boundary", () => {
    const now = new Date("2026-06-15T02:00:00Z");
    const today = resolveDateOperand({ kind: "today" }, now, {
      timezone: "America/New_York",
    }) as any;
    expect(today.start.toISOString()).toBe("2026-06-14T04:00:00.000Z");
    expect(today.end.toISOString()).toBe("2026-06-15T04:00:00.000Z");
  });

  it("matches all-day dates by their UTC day regardless of timezone", () => {
    const status = prop({ id: "d", type: "date" });
    const now = new Date("2026-06-15T02:00:00Z");
    const matches = (start: string) =>
      evaluateFilter(
        row("r", { d: { start } }),
        { property: "d", operator: "is", value: { kind: "today" } },
        { properties: new Map([["d", status]]), now, timezone: "America/New_York" },
      );
    expect(matches("2026-06-14T00:00:00.000Z")).toBe(true);
    expect(matches("2026-06-15T00:00:00.000Z")).toBe(false);
  });
});

describe("sorting", () => {
  const select = prop({
    id: "s",
    type: "select",
    options: [
      { id: "z", name: "Zebra", color: "gray", sortIndex: 1 },
      { id: "a", name: "Apple", color: "gray", sortIndex: 2 },
    ],
  });
  const props = new Map([["s", select]]);

  it("orders select values by option order with empties last either way", () => {
    const rows = [row("none", { s: null }), row("a", { s: "a" }), row("z", { s: "z" })];
    expect(sortRows(rows, [{ property: "s", direction: "asc" }], props).map((r) => r.id)).toEqual([
      "z",
      "a",
      "none",
    ]);
    expect(sortRows(rows, [{ property: "s", direction: "desc" }], props).map((r) => r.id)).toEqual([
      "a",
      "z",
      "none",
    ]);
  });

  it("emits the same option order in SQL", () => {
    const term = sqlSortTerm(select, "pv0", "asc")!;
    expect(term.sql).toContain("WHEN 'z' THEN 0");
    expect(term.sql).toContain("WHEN 'a' THEN 1");
  });

  it("sorts text naturally and case-insensitively", () => {
    const text = prop({ id: "t", type: "text" });
    const rows = ["item 10", "Item 2", "apple"].map((v) =>
      row(v, { t: [{ type: "text", text: v, styles: {} }] }),
    );
    const sorted = sortRows(rows, [{ property: "t", direction: "asc" }], new Map([["t", text]]));
    expect(sorted.map((r) => r.id)).toEqual(["apple", "Item 2", "item 10"]);
  });

  it("sorts chart categories by option order and buckets numerically", () => {
    expect(sortCategories(["a", "", "z"], select, false)).toEqual(["z", "a", ""]);
    expect(sortCategories(["100", "20", "3"], prop({ id: "n", type: "number" }), false)).toEqual([
      "3",
      "20",
      "100",
    ]);
  });
});

describe("formula rename", () => {
  it("only touches prop() string arguments", () => {
    expect(renamePropReference('prop("Old") + prop("Other") + "Old"', "Old", "New")).toBe(
      'prop("New") + prop("Other") + "Old"',
    );
    expect(renamePropReference("prop('Old')", "Old", 'Ne"w')).toBe("prop('Ne\"w')");
  });
});

describe("computed meta", () => {
  it("formats created time with its configured date format", () => {
    const core = propertyType("created_time");
    const text = core.toText("2026-06-15T09:30:00.000Z", {
      dateFormat: "year_month_day",
      timeFormat: "24",
    });
    expect(text.startsWith("2026/06/15")).toBe(true);
  });

  it("matches created-by against @me", () => {
    const core = propertyType("created_by");
    expect(
      core.matches(["u1"], {
        operator: "contains",
        operand: "@me",
        config: {},
        now: new Date(),
        userId: "u1",
      }),
    ).toBe(true);
  });
});

describe("unique id display", () => {
  it("uses the configured prefix over the stored one", () => {
    const core = propertyType("unique_id");
    expect(core.toText({ prefix: "OLD", number: 4 }, { prefix: "NEW" })).toBe("NEW-4");
  });
});

describe("calendar spans", () => {
  const date = prop({ id: "d", type: "date" });
  const end = prop({ id: "e", type: "date" });

  it("keeps the time of day and duration when an event is moved", () => {
    const moved = shiftedDate(
      { start: "2026-06-10T14:30:00.000Z", end: "2026-06-12T16:00:00.000Z", hasTime: true },
      3,
    );
    expect(moved.start).toBe("2026-06-13T14:30:00.000Z");
    expect(moved.end).toBe("2026-06-15T16:00:00.000Z");
    expect(moved.hasTime).toBe(true);
  });

  it("reads the end from the configured end date property", () => {
    const r = row("r", {
      d: { start: "2026-06-10T00:00:00.000Z" },
      e: { start: "2026-06-13T00:00:00.000Z" },
    });
    const span = eventSpan(r, date, end)!;
    expect(span.end - span.start).toBe(3);
    expect(eventSpan(r, date, null)!.end - eventSpan(r, date, null)!.start).toBe(0);
  });

  it("puts a timed event on its wall-clock day in the viewer's zone", () => {
    // 23:30 on 9 June in Bogota (UTC-5, no daylight saving) is 04:30 UTC on the 10th.
    const r = row("late", { d: { start: "2026-06-10T04:30:00.000Z", hasTime: true } });
    const day = (y: number, m: number, d: number) => Date.UTC(y, m, d) / 86400000;
    expect(eventSpan(r, date, null)!.start).toBe(day(2026, 5, 10));
    expect(eventSpan(r, date, null, "America/Bogota")!.start).toBe(day(2026, 5, 9));
    expect(eventSpan(r, date, null, "America/Bogota")!.end).toBe(day(2026, 5, 9));
  });

  it("keeps all-day dates on their own day whatever the zone", () => {
    const r = row("day", { d: { start: "2026-06-10T00:00:00.000Z" } });
    expect(eventSpan(r, date, null, "America/Bogota")!.start).toBe(
      Date.UTC(2026, 5, 10) / 86400000,
    );
  });

  it("lays multi-day events out as spanning bars in separate lanes", () => {
    const days = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2026, 5, 8 + i)));
    const rows = [
      row("long", { d: { start: "2026-06-09T00:00:00.000Z", end: "2026-06-12T00:00:00.000Z" } }),
      row("short", { d: { start: "2026-06-10T00:00:00.000Z" } }),
      row("before", { d: { start: "2026-06-01T00:00:00.000Z", end: "2026-06-09T00:00:00.000Z" } }),
    ];
    const spans = new Map(rows.map((r) => [r.id, eventSpan(r, date, null)!]));
    const segments = layoutWeek(days, rows, spans);
    const long = segments.find((s) => s.row.id === "long")!;
    expect(long.colStart).toBe(1);
    expect(long.colSpan).toBe(4);
    expect(segments.find((s) => s.row.id === "short")!.lane).not.toBe(long.lane);
    const before = segments.find((s) => s.row.id === "before")!;
    expect(before.continuesBefore).toBe(true);
    expect(before.colSpan).toBe(2);
  });
});
