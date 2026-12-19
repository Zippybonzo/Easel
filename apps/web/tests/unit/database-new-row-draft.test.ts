import {
  type Placement,
  draftRow,
  placeNewRow,
  removeNewRow,
  settleNewRow,
} from "@/database/new-row";
import type { PropertyDTO, QueryResult, RowDTO } from "@/database/types";
import { describe, expect, it } from "vitest";

const status = {
  id: "status",
  name: "Status",
  type: "status",
  config: { defaultOptionId: "todo" },
  options: [
    { id: "todo", name: "To do", color: "gray", sortIndex: 0 },
    { id: "done", name: "Done", color: "green", sortIndex: 1 },
  ],
} as unknown as PropertyDTO;
const effort = { id: "effort", name: "Effort", type: "number", config: {} } as PropertyDTO;
const props = new Map([status, effort].map((p) => [p.id, p]));

const row = (id: string, sortIndex: number, values: Record<string, unknown> = {}): RowDTO => ({
  id,
  title: id,
  sortIndex,
  createdAt: "2026-01-01T00:00:00.000Z",
  archived: false,
  values,
});
const flat = (rows: RowDTO[], extra: Partial<QueryResult> = {}): QueryResult => ({
  rows,
  total: rows.length,
  ...extra,
});
const at = (extra: Partial<Placement> = {}): Placement => ({
  sorts: [],
  properties: props,
  groupProperty: null,
  ...extra,
});
const ids = (result: QueryResult) => result.rows.map((r) => r.id);

describe("draftRow", () => {
  it("starts with the given values and the status default, like the server", () => {
    const draft = draftRow("N", { effort: 3 }, [status, effort], "alice");
    expect(draft.values).toEqual({ effort: 3, status: "todo" });
    expect(draft.createdBy).toBe("alice");
  });

  it("keeps a status that was given", () => {
    expect(draftRow("N", { status: "done" }, [status], null).values.status).toBe("done");
  });
});

describe("placeNewRow", () => {
  const base = flat([row("a", 1), row("b", 2), row("c", 3)]);

  it("adds at the end of an unsorted list", () => {
    const placed = placeNewRow(base, draftRow("N", {}, [], null), at())!;
    expect(ids(placed.result)).toEqual(["a", "b", "c", "N"]);
    expect(placed.result.total).toBe(4);
    expect(placed.shown).toBe(true);
  });

  it("adds at an index (add below) with a sort index between its neighbours", () => {
    const placed = placeNewRow(base, draftRow("N", {}, [], null), at({ index: 1 }))!;
    expect(ids(placed.result)).toEqual(["a", "N", "b", "c"]);
    expect(placed.result.rows[1]!.sortIndex).toBe(1.5);
  });

  it("counts but doesn't draw a row that lands past a paged list's end", () => {
    const placed = placeNewRow({ ...base, nextCursor: "x" }, draftRow("N", {}, [], null), at())!;
    expect(placed.shown).toBe(false);
    expect(ids(placed.result)).toEqual(["a", "b", "c"]);
    expect(placed.result.total).toBe(4);
  });

  it("places by the view's sort", () => {
    const sorted = flat([row("a", 1, { effort: 1 }), row("b", 2, { effort: 5 })]);
    const placed = placeNewRow(
      sorted,
      draftRow("N", { effort: 3 }, [], null),
      at({ sorts: [{ property: "effort", direction: "asc" }] }),
    )!;
    expect(ids(placed.result)).toEqual(["a", "N", "b"]);
  });

  it("puts a row into the group its value belongs to", () => {
    const grouped: QueryResult = {
      rows: [row("a", 1, { status: "todo" }), row("b", 2, { status: "done" })],
      groups: [
        { key: "todo", label: "To do", count: 1, rows: [row("a", 1, { status: "todo" })] },
        { key: "done", label: "Done", count: 1, rows: [row("b", 2, { status: "done" })] },
      ],
      total: 2,
    };
    const placed = placeNewRow(
      grouped,
      draftRow("N", { status: "done" }, [status], null),
      at({ groupProperty: status }),
    )!;
    expect(placed.result.groups![1]!.rows!.map((r) => r.id)).toEqual(["b", "N"]);
    expect(placed.result.groups![1]!.count).toBe(2);
    expect(ids(placed.result)).toEqual(["a", "b", "N"]);
  });

  it("leaves it to the server when the group isn't on screen or isn't a plain value", () => {
    const grouped: QueryResult = {
      rows: [],
      groups: [{ key: "todo", label: "To do", count: 0, rows: [] }],
      total: 0,
    };
    const draft = draftRow("N", { status: "done" }, [status], null);
    expect(placeNewRow(grouped, draft, at({ groupProperty: status }))).toBeNull();
    expect(placeNewRow(grouped, draft, at({ groupProperty: effort }))).toBeNull();
  });
});

describe("settling and failing", () => {
  it("swaps in the server's row but keeps what was typed meanwhile", () => {
    const draft = draftRow("N", { effort: 1 }, [status], null);
    const placed = placeNewRow(flat([row("a", 1)]), draft, at())!.result;
    const typed: QueryResult = {
      ...placed,
      rows: placed.rows.map((r) =>
        r.id === "N" ? { ...r, values: { ...r.values, title: "Typed" } } : r,
      ),
    };
    const server = { ...row("N", 9, { effort: 1, status: "todo", uid: "T-1" }), title: "" };
    const settled = settleNewRow(typed, draft, server).rows[1]!;
    expect(settled.sortIndex).toBe(9);
    expect(settled.values).toEqual({ effort: 1, status: "todo", uid: "T-1", title: "Typed" });
  });

  it("takes a refused row back out", () => {
    const placed = placeNewRow(base(), draftRow("N", {}, [], null), at())!.result;
    const removed = removeNewRow(placed, "N");
    expect(ids(removed)).toEqual(["a"]);
    expect(removed.total).toBe(1);
  });
});

function base() {
  return flat([row("a", 1)]);
}
