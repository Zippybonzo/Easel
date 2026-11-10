import type { RoomDelta } from "@/collab/room";
import { type LiveContext, applyDelta, createCoalescer } from "@/database/live-delta";
import type { PropertyDTO, QueryResult, RowDTO } from "@/database/types";
import { describe, expect, it, vi } from "vitest";

const prop = (id: string, type: string): PropertyDTO =>
  ({ id, name: id, type, config: {}, options: [], sortIndex: 1 }) as unknown as PropertyDTO;
const props = new Map([
  ["t", prop("t", "title")],
  ["n", prop("n", "number")],
]);
const row = (id: string, n: number | null, sortIndex = n ?? 0): RowDTO => ({
  id,
  title: id,
  sortIndex,
  createdAt: "",
  archived: false,
  values: { t: [{ type: "text", text: id, styles: {} }], n },
});
const result = (rows: RowDTO[], extra: Partial<QueryResult> = {}): QueryResult => ({
  rows,
  total: rows.length,
  ...extra,
});
const ctx = (over: Partial<LiveContext> = {}): LiveContext => ({
  properties: props,
  filter: null,
  sorts: [],
  groupPropertyId: null,
  search: "",
  protectedCells: new Set(),
  aggregates: null,
  userId: null,
  ...over,
});
const delta = (d: Partial<RoomDelta>): RoomDelta => ({
  seq: 1,
  actor: { userId: "u2" },
  scope: "db",
  kind: "upsert",
  ...d,
});

describe("applyDelta", () => {
  it("patches a loaded cell in place and reports what changed", () => {
    const before = result([row("a", 1), row("b", 2)]);
    const out = applyDelta(before, delta({ records: [{ id: "a", values: { n: 5 } }] }), ctx());
    expect(out.result.rows[0]!.values.n).toBe(5);
    expect(out.result.rows[1]).toBe(before.rows[1]);
    expect(out.changes).toEqual([{ rowId: "a", fieldIds: ["n"] }]);
    expect(out.reload).toBe(false);
  });

  it("ignores a value that is already there and never overwrites a cell being edited", () => {
    const before = result([row("a", 1)]);
    expect(
      applyDelta(before, delta({ records: [{ id: "a", values: { n: 1 } }] }), ctx()).result,
    ).toBe(before);
    const guarded = applyDelta(
      before,
      delta({ records: [{ id: "a", values: { n: 9 } }] }),
      ctx({ protectedCells: new Set(["a:n"]) }),
    );
    expect(guarded.result.rows[0]!.values.n).toBe(1);
    expect(guarded.changes).toEqual([]);
  });

  it("places a new row with the view's sort and filter, without a reload", () => {
    const before = result([row("a", 1), row("c", 3)]);
    const sorts = [{ property: "n", direction: "asc" as const }];
    const added = applyDelta(
      before,
      delta({ records: [{ ...row("b", 2), full: true }] }),
      ctx({ sorts }),
    );
    expect(added.result.rows.map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(added.result.total).toBe(3);
    expect(added.reload).toBe(false);

    const filter = {
      op: "and" as const,
      conditions: [{ property: "n", operator: "greater_than", value: 10 }],
    };
    const hidden = applyDelta(
      before,
      delta({ records: [{ ...row("b", 2), full: true }] }),
      ctx({ filter: filter as never }),
    );
    expect(hidden.result).toBe(before);
  });

  it("removes a row an edit made no longer match the filter", () => {
    const filter = {
      op: "and" as const,
      conditions: [{ property: "n", operator: "greater_than", value: 0 }],
    };
    const out = applyDelta(
      result([row("a", 1)]),
      delta({ records: [{ id: "a", values: { n: -4 } }] }),
      ctx({ filter: filter as never }),
    );
    expect(out.result.rows).toEqual([]);
    expect(out.result.total).toBe(0);
  });

  it("re-sorts after an edit to a sort key, and applies reorder and delete", () => {
    const sorts = [{ property: "n", direction: "asc" as const }];
    const out = applyDelta(
      result([row("a", 1), row("b", 2)]),
      delta({ records: [{ id: "a", values: { n: 9 } }] }),
      ctx({ sorts }),
    );
    expect(out.result.rows.map((r) => r.id)).toEqual(["b", "a"]);
    const moved = applyDelta(
      result([row("a", 1), row("b", 2)]),
      delta({ kind: "reorder", records: [{ id: "a", sortIndex: 5 }] }),
      ctx(),
    );
    expect(moved.result.rows.map((r) => r.id)).toEqual(["b", "a"]);
    const gone = applyDelta(
      result([row("a", 1), row("b", 2)]),
      delta({ kind: "delete", ids: ["a", "zzz"] }),
      ctx(),
    );
    expect(gone.result.rows.map((r) => r.id)).toEqual(["b"]);
    expect(gone.result.total).toBe(1);
  });

  it("keeps a footer sum honest locally when every row is loaded", () => {
    const before = result([row("a", 1), row("b", 2)], { aggregations: { n: 3 } });
    const out = applyDelta(
      before,
      delta({ records: [{ id: "a", values: { n: 10 } }] }),
      ctx({ aggregates: { n: "sum" } }),
    );
    expect(out.reload).toBe(false);
    expect(out.result.aggregations).toEqual({ n: 12 });
  });

  it("only asks for a reload when it cannot place the change", () => {
    const base = result([row("a", 1)]);
    expect(applyDelta(base, delta({ kind: "schema" }), ctx()).reload).toBe(true);
    expect(applyDelta(base, delta({ kind: "resync" }), ctx()).reload).toBe(true);
    expect(
      applyDelta(base, delta({ records: [{ ...row("b", 2), full: true }] }), ctx({ search: "x" }))
        .reload,
    ).toBe(true);
    expect(
      applyDelta(base, delta({ records: [{ id: "zz", values: { n: 3 } }] }), ctx()).reload,
    ).toBe(false);
    const filter = {
      op: "and" as const,
      conditions: [{ property: "n", operator: "equals", value: 3 }],
    };
    expect(
      applyDelta(
        base,
        delta({ records: [{ id: "zz", values: { n: 3 } }] }),
        ctx({ filter: filter as never }),
      ).reload,
    ).toBe(true);
    const agg = { n: "sum" as const };
    expect(
      applyDelta(
        base,
        delta({ records: [{ id: "a", values: { n: 3 } }] }),
        ctx({ aggregates: agg }),
      ).reload,
    ).toBe(false);
    expect(
      applyDelta(
        result([row("a", 1)], { nextCursor: "c" }),
        delta({ records: [{ id: "a", values: { n: 3 } }] }),
        ctx({ aggregates: agg }),
      ).reload,
    ).toBe(true);
  });
});

describe("createCoalescer", () => {
  it("turns a burst of requests into one run", () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const c = createCoalescer(run, 250);
    for (let i = 0; i < 10; i++) c.request();
    vi.advanceTimersByTime(300);
    expect(run).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
