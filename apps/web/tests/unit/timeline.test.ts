import type { RowDTO } from "@/database/types";
import {
  dayOf,
  dayPosition,
  isAllDay,
  isoForDay,
  isoWeekNumber,
  shiftIso,
  startOfWeek,
  todayDay,
  weekday,
} from "@/database/views/timeline/dates";
import {
  applyDrag,
  barRect,
  clampDays,
  connectorPath,
  dependencyEdges,
  indexAt,
  offsetsOf,
  previewSpan,
  spanOf,
  visibleColumns,
  visibleItems,
} from "@/database/views/timeline/layout";
import {
  ZOOMS,
  cellLabel,
  nextWindow,
  normalizeZoom,
  snapDays,
  tierCells,
  timelineRange,
  weekendDays,
} from "@/database/views/timeline/zoom";
import { describe, expect, it } from "vitest";

const row = (values: Record<string, unknown>, id = "r1"): RowDTO => ({
  id,
  title: "Task",
  sortIndex: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  archived: false,
  values,
});

const props = { dateId: "d", endId: null };
const sep = (d: number) => dayOf(2026, 8, d);

describe("timeline day arithmetic", () => {
  it("maps all-day values to their UTC calendar day regardless of zone", () => {
    const iso = "2026-09-30T00:00:00.000Z";
    expect(dayPosition(iso, true, "America/Los_Angeles")).toBe(sep(30));
    expect(dayPosition(iso, true, "Asia/Tokyo")).toBe(sep(30));
    expect(isoForDay(sep(30))).toBe(iso);
  });

  it("places timed values on the viewer's local day with a fractional hour", () => {
    const iso = "2026-09-30T03:00:00.000Z";
    expect(dayPosition(iso, false, "UTC")).toBeCloseTo(sep(30) + 3 / 24);
    expect(dayPosition(iso, false, "America/New_York")).toBeCloseTo(sep(29) + 23 / 24);
    expect(todayDay(new Date(iso), "America/New_York")).toBe(sep(29));
  });

  it("detects all-day values", () => {
    expect(isAllDay({ start: "2026-09-30T00:00:00.000Z" })).toBe(true);
    expect(isAllDay({ start: "2026-09-30T00:00:00.000Z", hasTime: true })).toBe(false);
    expect(isAllDay({ start: "2026-09-30T09:00:00.000Z" })).toBe(false);
    expect(isAllDay({ start: "2026-09-30T09:00:00.000Z", hasTime: false })).toBe(true);
  });

  it("shifts timed values by calendar days across a DST change, keeping wall time", () => {
    const before = "2026-03-07T14:00:00.000Z";
    const after = shiftIso(before, false, 1, "America/New_York");
    expect(after).toBe("2026-03-08T13:00:00.000Z");
    expect(shiftIso(after, false, -1, "America/New_York")).toBe(before);
    const london = shiftIso("2026-10-24T08:30:00.000Z", false, 1, "Europe/London");
    expect(london).toBe("2026-10-25T09:30:00.000Z");
  });

  it("shifts all-day values by exact UTC days", () => {
    expect(shiftIso("2026-03-07T00:00:00.000Z", true, 2, "America/New_York")).toBe(
      "2026-03-09T00:00:00.000Z",
    );
  });

  it("computes weekdays and week starts from the workspace setting", () => {
    expect(weekday(0)).toBe(4);
    expect(weekday(sep(30))).toBe(3);
    expect(startOfWeek(sep(30), 1)).toBe(sep(28));
    expect(startOfWeek(sep(30), 0)).toBe(sep(27));
    expect(startOfWeek(sep(27), 1)).toBe(sep(21));
    expect(isoWeekNumber(sep(30))).toBe(40);
    expect(isoWeekNumber(dayOf(2027, 0, 1))).toBe(53);
  });
});

describe("timeline zoom columns", () => {
  it("normalises legacy and unknown zooms", () => {
    expect(normalizeZoom("hours")).toBe("day");
    expect(normalizeZoom("quarter")).toBe("quarter");
    expect(normalizeZoom(undefined)).toBe("week");
  });

  it("builds day cells for day-based zooms", () => {
    const cells = tierCells("day", sep(28), sep(30) + 0.5, 1);
    expect(cells.map((c) => c.start)).toEqual([sep(28), sep(29), sep(30)]);
    expect(cellLabel("day", sep(30), "day")).toBe("Wed 30");
    expect(cellLabel("day", sep(30), "week")).toBe("30");
  });

  it("aligns week cells to the configured week start", () => {
    const monday = tierCells("week", sep(30), sep(30) + 10, 1);
    expect(monday[0]!.start).toBe(sep(28));
    expect(monday.map((c) => c.end - c.start)).toEqual([7, 7]);
    const sunday = tierCells("week", sep(30), sep(30) + 1, 0);
    expect(sunday[0]!.start).toBe(sep(27));
  });

  it("builds month, quarter and year cells of the right length", () => {
    const months = tierCells("month", dayOf(2026, 0, 15), dayOf(2026, 3, 1), 1);
    expect(months.map((c) => c.end - c.start)).toEqual([31, 28, 31]);
    expect(cellLabel("month", months[1]!.start, "week")).toBe("February 2026");
    expect(cellLabel("month", months[1]!.start, "year")).toBe("Feb");
    const quarters = tierCells("quarter", dayOf(2026, 4, 2), dayOf(2026, 7, 1), 1);
    expect(quarters.map((c) => c.start)).toEqual([dayOf(2026, 3, 1), dayOf(2026, 6, 1)]);
    expect(cellLabel("quarter", quarters[1]!.start, "quarter")).toBe("Q3 2026");
    const years = tierCells("year", dayOf(2024, 5, 1), dayOf(2025, 1, 1), 1);
    expect(years.map((c) => c.end - c.start)).toEqual([366, 365]);
  });

  it("lists weekend days in a range", () => {
    expect(weekendDays(sep(28), sep(28) + 7)).toEqual([sep(28) + 5, sep(28) + 6]);
  });

  it("keeps the scrollable range within browser limits at every zoom", () => {
    for (const key of Object.keys(ZOOMS) as (keyof typeof ZOOMS)[]) {
      const range = timelineRange(key, sep(30));
      expect((range.end - range.start) * ZOOMS[key].dayWidth).toBeLessThanOrEqual(3_000_001);
      expect(range.end - range.start).toBeGreaterThan(365 * 20);
    }
  });

  it("virtualises columns to the viewport plus overscan", () => {
    const cols = visibleColumns(440, 440, 1000, 44, 0);
    expect(cols).toEqual({ from: 1010, to: 1020 });
    const over = visibleColumns(440, 440, 1000, 44, 88);
    expect(over).toEqual({ from: 1008, to: 1022 });
  });
});

describe("timeline snapping and windows", () => {
  it("snaps pixel deltas to the zoom unit", () => {
    expect(snapDays(60, "week")).toBe(1);
    expect(snapDays(20, "week")).toBe(0);
    expect(snapDays(-70, "week")).toBe(-2);
    expect(snapDays(10, "year")).toBe(7);
    expect(snapDays(6, "year")).toBe(0);
    expect(Object.is(snapDays(-5, "week"), -0)).toBe(false);
  });

  it("extends the fetch window only when the viewport nears its edge", () => {
    const first = nextWindow(null, { from: sep(1), to: sep(30) });
    expect(first.from).toBeLessThanOrEqual(sep(1) - 29);
    expect(first.to).toBeGreaterThanOrEqual(sep(30) + 29);
    expect(nextWindow(first, { from: sep(3), to: sep(30) + 2 })).toBe(first);
    const moved = nextWindow(first, { from: sep(30) + 60, to: sep(30) + 90 });
    expect(moved).not.toBe(first);
    expect(moved.from).toBeLessThanOrEqual(sep(30) + 60);
    expect(moved.to).toBeGreaterThanOrEqual(sep(30) + 90);
  });

  it("shrinks an oversized window after zooming in", () => {
    const wide = nextWindow(null, { from: dayOf(2025, 0, 1), to: dayOf(2027, 0, 1) });
    const narrow = nextWindow(wide, { from: sep(28), to: sep(30) + 7 });
    expect(narrow.to - narrow.from).toBeLessThan(wide.to - wide.from);
  });
});

describe("timeline bar geometry", () => {
  it("spans all-day ranges inclusively", () => {
    const r = row({ d: { start: "2026-09-28T00:00:00.000Z", end: "2026-09-30T00:00:00.000Z" } });
    const span = spanOf(r, props, "UTC", false)!;
    expect(span).toEqual({ start: sep(28), end: sep(31), allDay: true });
    expect(barRect(span, sep(1), 44)).toEqual({ x: 27 * 44, width: 3 * 44 });
  });

  it("gives single dates a one-day bar", () => {
    const span = spanOf(row({ d: { start: "2026-09-30T00:00:00.000Z" } }), props, "UTC", false)!;
    expect(span.end - span.start).toBe(1);
  });

  it("uses exact hours for timed values when the zoom allows it", () => {
    const r = row({
      d: { start: "2026-09-30T06:00:00.000Z", end: "2026-09-30T18:00:00.000Z", hasTime: true },
    });
    const exact = spanOf(r, props, "UTC", true)!;
    expect(exact.start).toBeCloseTo(sep(30) + 0.25);
    expect(exact.end).toBeCloseTo(sep(30) + 0.75);
    expect(spanOf(r, props, "UTC", false)).toEqual({ start: sep(30), end: sep(31), allDay: false });
    expect(barRect({ start: 10, end: 10.01, allDay: false }, 10, 120).width).toBe(10);
  });

  it("reads the end from a separate property", () => {
    const r = row({
      d: { start: "2026-09-28T00:00:00.000Z" },
      e: { start: "2026-10-02T00:00:00.000Z" },
    });
    const span = spanOf(r, { dateId: "d", endId: "e" }, "UTC", false)!;
    expect(span.end - span.start).toBe(5);
  });

  it("returns no span for undated rows", () => {
    expect(spanOf(row({}), props, "UTC", false)).toBeNull();
    expect(spanOf(row({ d: { start: "nope" } }), props, "UTC", false)).toBeNull();
  });

  it("previews and clamps edge drags so a bar never inverts", () => {
    const span = { start: 10, end: 13, allDay: true };
    expect(previewSpan(span, "move", 2)).toEqual({ start: 12, end: 15, allDay: true });
    expect(previewSpan(span, "start", 5)).toEqual({ start: 12, end: 13, allDay: true });
    expect(previewSpan(span, "end", -9)).toEqual({ start: 10, end: 11, allDay: true });
    expect(clampDays(span, "start", 5)).toBe(2);
    expect(clampDays(span, "end", -5)).toBe(-2);
    expect(clampDays(span, "move", 5)).toBe(5);
  });
});

describe("timeline drag patches", () => {
  const allDay = row({
    d: { start: "2026-09-28T00:00:00.000Z", end: "2026-09-30T00:00:00.000Z", hasTime: false },
  });
  const span = spanOf(allDay, props, "UTC", false)!;

  it("moves a range keeping its duration", () => {
    expect(applyDrag(allDay, props, "move", 3, "UTC", span)).toEqual({
      d: { start: "2026-10-01T00:00:00.000Z", end: "2026-10-03T00:00:00.000Z", hasTime: false },
    });
  });

  it("resizes either edge", () => {
    expect(applyDrag(allDay, props, "end", 2, "UTC", span)).toEqual({
      d: { start: "2026-09-28T00:00:00.000Z", end: "2026-10-02T00:00:00.000Z", hasTime: false },
    });
    expect(applyDrag(allDay, props, "start", -1, "UTC", span)).toEqual({
      d: { start: "2026-09-27T00:00:00.000Z", end: "2026-09-30T00:00:00.000Z", hasTime: false },
    });
    expect(applyDrag(allDay, props, "end", -2, "UTC", span)).toEqual({
      d: { start: "2026-09-28T00:00:00.000Z", end: null, hasTime: false },
    });
  });

  it("turns a single date into a range when its start is dragged earlier", () => {
    const single = row({ d: { start: "2026-09-30T00:00:00.000Z" } });
    const s = spanOf(single, props, "UTC", false)!;
    expect(applyDrag(single, props, "start", -2, "UTC", s)).toEqual({
      d: { start: "2026-09-28T00:00:00.000Z", end: "2026-09-30T00:00:00.000Z" },
    });
    expect(applyDrag(single, props, "start", 2, "UTC", s)).toBeNull();
  });

  it("moves both properties in one patch when the end is separate", () => {
    const r = row({
      d: { start: "2026-09-28T00:00:00.000Z" },
      e: { start: "2026-10-02T00:00:00.000Z" },
    });
    const both = { dateId: "d", endId: "e" };
    const s = spanOf(r, both, "UTC", false)!;
    expect(applyDrag(r, both, "move", 1, "UTC", s)).toEqual({
      d: { start: "2026-09-29T00:00:00.000Z" },
      e: { start: "2026-10-03T00:00:00.000Z" },
    });
    expect(applyDrag(r, both, "end", 1, "UTC", s)).toEqual({
      e: { start: "2026-10-03T00:00:00.000Z" },
    });
  });

  it("keeps wall-clock times when moving timed bars across DST", () => {
    const r = row({
      d: { start: "2026-03-07T14:00:00.000Z", end: "2026-03-07T15:00:00.000Z", hasTime: true },
    });
    const s = spanOf(r, props, "America/New_York", false)!;
    expect(applyDrag(r, props, "move", 1, "America/New_York", s)).toEqual({
      d: { start: "2026-03-08T13:00:00.000Z", end: "2026-03-08T14:00:00.000Z", hasTime: true },
    });
  });
});

describe("timeline row virtualisation", () => {
  const items = [
    { kind: "group", key: "a", label: "A", count: 2, collapsed: false },
    { kind: "row", row: row({}, "1") },
    { kind: "row", row: row({}, "2") },
    { kind: "new", groupKey: "a" },
  ] as const;

  it("stacks item offsets and finds the item under a point", () => {
    const offsets = offsetsOf([...items]);
    expect(offsets).toEqual([0, 44, 90, 136, 172]);
    expect(indexAt(offsets, 0)).toBe(0);
    expect(indexAt(offsets, 43)).toBe(0);
    expect(indexAt(offsets, 44)).toBe(1);
    expect(indexAt(offsets, 171)).toBe(3);
    expect(indexAt(offsets, 172)).toBe(-1);
    expect(indexAt(offsets, -1)).toBe(-1);
  });

  it("renders only the visible slice plus overscan", () => {
    const many = Array.from({ length: 1000 }, (_, i) => ({
      kind: "row" as const,
      row: row({}, `${i}`),
    }));
    const offsets = offsetsOf(many);
    expect(visibleItems(offsets, 3400, 3740, 5)).toEqual({ from: 68, to: 87 });
    expect(visibleItems(offsets, 0, 200, 5)).toEqual({ from: 0, to: 10 });
    expect(visibleItems(offsets, 45_800, 46_200, 5).to).toBe(1000);
  });
});

describe("timeline dependencies", () => {
  it("draws edges from blockers to the rows they block", () => {
    const rows = [
      row({ dep: [] }, "a"),
      row({ dep: ["a", "missing", "b"] }, "b"),
      row({ dep: ["b"] }, "c"),
    ];
    expect(dependencyEdges(rows, "dep")).toEqual([
      { from: "a", to: "b" },
      { from: "b", to: "c" },
    ]);
  });

  it("routes connectors forwards and around when the target starts earlier", () => {
    expect(connectorPath(0, 10, 100, 50)).toBe("M0,10 H10 V50 H100");
    expect(connectorPath(100, 10, 50, 50)).toBe("M100,10 H110 V30 H40 V50 H50");
  });
});
