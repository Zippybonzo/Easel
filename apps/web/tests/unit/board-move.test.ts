import {
  type ColumnCards,
  applyBoardMove,
  columnKeysOf,
  dropForSlot,
  dropValue,
  droppedBelow,
  homeSlot,
  nextSlot,
  planBoardMove,
  undoOf,
} from "@/database/board-move";
import type { GroupResult, PropertyDTO, QueryResult, RowDTO } from "@/database/types";
import { describe, expect, it } from "vitest";

const status = { id: "st", type: "status", name: "Status" } as PropertyDTO;
const tags = { id: "tg", type: "multi_select", name: "Tags" } as PropertyDTO;
const done = { id: "dn", type: "checkbox", name: "Done" } as PropertyDTO;

const row = (id: string, sortIndex: number, values: Record<string, unknown> = {}): RowDTO =>
  ({ id, title: id, sortIndex, values }) as unknown as RowDTO;

const group = (key: string, rows: RowDTO[]): GroupResult => ({
  key,
  label: key || "No Status",
  count: rows.length,
  rows,
});

const board = (): GroupResult[] => [
  group("", [row("n1", 500, { st: null })]),
  group("todo", [
    row("a", 1000, { st: "todo" }),
    row("b", 2000, { st: "todo" }),
    row("c", 3000, { st: "todo" }),
    row("d", 4000, { st: "todo" }),
  ]),
  group("doing", [row("x", 1500, { st: "doing" }), row("y", 2500, { st: "doing" })]),
  group("done", []),
];

const resultOf = (groups: GroupResult[]): QueryResult => ({
  rows: groups.flatMap((g) => g.rows ?? []),
  groups,
  total: groups.reduce((n, g) => n + g.count, 0),
});

const idsOf = (result: QueryResult, key: string) =>
  result.groups!.find((g) => g.key === key)!.rows!.map((r) => r.id);

const plan = (
  drop: Partial<Parameters<typeof planBoardMove>[2]> & { rowId: string },
  options = { sorted: false },
  groups = board(),
  property = status,
) =>
  planBoardMove(
    groups,
    property,
    { fromKey: "todo", toKey: "todo", overId: null, below: false, ...drop },
    options,
  );

describe("dropValue", () => {
  it("sets single values and clears them for the empty column", () => {
    expect(dropValue(status, "todo", "todo", "done")).toBe("done");
    expect(dropValue(status, "todo", "todo", "")).toBeNull();
  });

  it("swaps one tag for another and keeps the rest", () => {
    expect(dropValue(tags, ["a", "b"], "a", "c")).toEqual(["b", "c"]);
    expect(dropValue(tags, ["a", "b"], "a", "")).toEqual(["b"]);
    expect(dropValue(tags, ["a", "c"], "a", "c")).toEqual(["c"]);
  });

  it("maps checkbox columns to booleans", () => {
    expect(dropValue(done, false, "false", "true")).toBe(true);
    expect(dropValue(done, true, "true", "false")).toBe(false);
  });
});

describe("columnKeysOf", () => {
  it("lists the columns a value belongs to", () => {
    expect(columnKeysOf(status, "todo")).toEqual(["todo"]);
    expect(columnKeysOf(status, null)).toEqual([""]);
    expect(columnKeysOf(tags, ["a", "b"])).toEqual(["a", "b"]);
    expect(columnKeysOf(tags, [])).toEqual([""]);
    expect(columnKeysOf(done, true)).toEqual(["true"]);
    expect(columnKeysOf(done, undefined)).toEqual(["false"]);
  });
});

describe("droppedBelow", () => {
  it("compares the dragged centre with the target centre", () => {
    expect(droppedBelow({ top: 100, height: 40 }, { top: 60, height: 40 })).toBe(true);
    expect(droppedBelow({ top: 50, height: 40 }, { top: 60, height: 40 })).toBe(false);
    expect(droppedBelow(null, { top: 0, height: 10 })).toBe(false);
  });
});

describe("planBoardMove within a column", () => {
  it("lands after the target when dragging down", () => {
    const move = plan({ rowId: "a", overId: "c" })!;
    expect(move.index).toBe(2);
    expect(move.afterId).toBe("c");
    expect(move.beforeId).toBe("d");
    expect(move.sortIndex).toBe(3500);
    expect(move.values).toBeNull();
    expect(move.reorder).toBe(true);
  });

  it("lands before the target when dragging up", () => {
    const move = plan({ rowId: "d", overId: "b" })!;
    expect(move.index).toBe(1);
    expect(move.afterId).toBe("a");
    expect(move.beforeId).toBe("b");
    expect(move.sortIndex).toBe(1500);
  });

  it("moves to the top and the bottom with an open neighbour", () => {
    const top = plan({ rowId: "c", overId: "a" })!;
    expect(top.afterId).toBeNull();
    expect(top.beforeId).toBe("a");
    expect(top.sortIndex).toBe(1000 - 1024);
    const bottom = plan({ rowId: "a" })!;
    expect(bottom.index).toBe(3);
    expect(bottom.afterId).toBe("d");
    expect(bottom.beforeId).toBeNull();
    expect(bottom.sortIndex).toBe(4000 + 1024);
  });

  it("does nothing when the card ends up where it started", () => {
    expect(plan({ rowId: "b", overId: "b" })).toBeNull();
    expect(plan({ rowId: "d" })).toBeNull();
  });

  it("does nothing on a sorted board", () => {
    expect(plan({ rowId: "a", overId: "c" }, { sorted: true })).toBeNull();
  });
});

describe("planBoardMove across columns", () => {
  it("inserts before the target by default and after it when dropped below", () => {
    const before = plan({ rowId: "a", toKey: "doing", overId: "y" })!;
    expect(before.index).toBe(1);
    expect(before.afterId).toBe("x");
    expect(before.beforeId).toBe("y");
    expect(before.sortIndex).toBe(2000);
    expect(before.values).toEqual({ st: "doing" });
    expect(before.keys).toEqual(["doing"]);

    const after = plan({ rowId: "a", toKey: "doing", overId: "y", below: true })!;
    expect(after.index).toBe(2);
    expect(after.afterId).toBe("y");
    expect(after.beforeId).toBeNull();
    expect(after.sortIndex).toBe(2500 + 1024);
  });

  it("appends when dropped on the column itself", () => {
    const move = plan({ rowId: "a", toKey: "doing" })!;
    expect(move.index).toBe(2);
    expect(move.afterId).toBe("y");
    expect(move.beforeId).toBeNull();
  });

  it("drops into an empty column without reordering", () => {
    const move = plan({ rowId: "b", toKey: "done" })!;
    expect(move.index).toBe(0);
    expect(move.afterId).toBeNull();
    expect(move.beforeId).toBeNull();
    expect(move.reorder).toBe(false);
    expect(move.sortIndex).toBe(2000);
    expect(move.values).toEqual({ st: "done" });
  });

  it("drops into the column without a value", () => {
    const move = plan({ rowId: "b", toKey: "", overId: "n1" })!;
    expect(move.values).toEqual({ st: null });
    expect(move.keys).toEqual([""]);
    expect(move.index).toBe(0);
    expect(move.beforeId).toBe("n1");
  });

  it("keeps the order untouched on a sorted board", () => {
    const move = plan({ rowId: "a", toKey: "doing", overId: "y" }, { sorted: true })!;
    expect(move.reorder).toBe(false);
    expect(move.sortIndex).toBe(1000);
    expect(move.values).toEqual({ st: "doing" });
  });

  it("refuses to cross columns for a property that cannot be dropped on", () => {
    const text = { id: "tx", type: "text", name: "Text" } as PropertyDTO;
    expect(
      plan({ rowId: "a", toKey: "doing", overId: "y" }, { sorted: false }, board(), text),
    ).toBeNull();
  });

  it("ignores a card that is not in its source column", () => {
    expect(plan({ rowId: "x", toKey: "doing", overId: "y" })).toBeNull();
    expect(plan({ rowId: "a", toKey: "missing" })).toBeNull();
  });
});

describe("applyBoardMove", () => {
  it("relocates the card, updates its value and fixes the counts in one pass", () => {
    const move = plan({ rowId: "a", toKey: "doing", overId: "y" })!;
    const next = applyBoardMove(resultOf(board()), move);
    expect(idsOf(next, "todo")).toEqual(["b", "c", "d"]);
    expect(idsOf(next, "doing")).toEqual(["x", "a", "y"]);
    const [todo, doing] = [next.groups![1]!, next.groups![2]!];
    expect(todo.count).toBe(3);
    expect(doing.count).toBe(3);
    const moved = doing.rows![1]!;
    expect(moved.values.st).toBe("doing");
    expect(moved.sortIndex).toBe(2000);
    expect(next.rows.map((r) => r.id)).toEqual(["n1", "b", "c", "d", "x", "a", "y"]);
  });

  it("reorders inside a column", () => {
    const move = plan({ rowId: "a", overId: "c" })!;
    const next = applyBoardMove(resultOf(board()), move);
    expect(idsOf(next, "todo")).toEqual(["b", "c", "a", "d"]);
    expect(next.groups![1]!.count).toBe(4);
  });

  it("fills an empty column and empties the no-value column", () => {
    const toEmpty = applyBoardMove(resultOf(board()), plan({ rowId: "b", toKey: "done" })!);
    expect(idsOf(toEmpty, "done")).toEqual(["b"]);
    expect(toEmpty.groups![3]!.count).toBe(1);

    const fromNone = applyBoardMove(
      resultOf(board()),
      plan({ rowId: "n1", fromKey: "", toKey: "done" })!,
    );
    expect(idsOf(fromNone, "")).toEqual([]);
    expect(fromNone.groups![0]!.count).toBe(0);
    expect(idsOf(fromNone, "done")).toEqual(["n1"]);
  });

  it("applies several drags in a row on top of each other", () => {
    let current = resultOf(board());
    const drags = [
      { rowId: "a", toKey: "doing", overId: "x" },
      { rowId: "b", toKey: "doing", overId: "a", below: true },
      { rowId: "a", fromKey: "doing", toKey: "done" },
    ];
    for (const drag of drags) {
      const move = plan(drag, { sorted: false }, current.groups!)!;
      current = applyBoardMove(current, move);
    }
    expect(idsOf(current, "todo")).toEqual(["c", "d"]);
    expect(idsOf(current, "doing")).toEqual(["b", "x", "y"]);
    expect(idsOf(current, "done")).toEqual(["a"]);
    expect(current.groups!.map((g) => g.count)).toEqual([1, 2, 3, 1]);
  });

  it("lets a settle step order the target column", () => {
    const move = plan({ rowId: "a", toKey: "doing", overId: "y" })!;
    const next = applyBoardMove(resultOf(board()), move, (rows) =>
      [...rows].sort((p, q) => q.sortIndex - p.sortIndex),
    );
    expect(idsOf(next, "doing")).toEqual(["y", "a", "x"]);
  });

  it("keeps a card in its other columns when it has several tags", () => {
    const groups = [
      group("a", [row("m", 1000, { tg: ["a", "b"] })]),
      group("b", [row("m", 1000, { tg: ["a", "b"] }), row("o", 2000, { tg: ["b"] })]),
      group("c", []),
    ];
    const move = planBoardMove(
      groups,
      tags,
      { rowId: "m", fromKey: "a", toKey: "c", overId: null, below: false },
      { sorted: false },
    )!;
    expect(move.values).toEqual({ tg: ["b", "c"] });
    const next = applyBoardMove(resultOf(groups), move);
    expect(idsOf(next, "a")).toEqual([]);
    expect(idsOf(next, "b")).toEqual(["m", "o"]);
    expect(idsOf(next, "c")).toEqual(["m"]);
    expect(next.groups!.map((g) => g.count)).toEqual([0, 2, 1]);
    expect(next.groups![1]!.rows![0]!.values.tg).toEqual(["b", "c"]);
  });

  it("does not double count a card already in the target column", () => {
    const groups = [
      group("a", [row("m", 1000, { tg: ["a", "c"] })]),
      group("c", [row("m", 1000, { tg: ["a", "c"] })]),
    ];
    const move = planBoardMove(
      groups,
      tags,
      { rowId: "m", fromKey: "a", toKey: "c", overId: null, below: false },
      { sorted: false },
    )!;
    const next = applyBoardMove(resultOf(groups), move);
    expect(idsOf(next, "c")).toEqual(["m"]);
    expect(next.groups!.map((g) => g.count)).toEqual([0, 1]);
  });

  it("leaves the card out of a column its new value does not belong to", () => {
    const groups = [
      group("a", [row("m", 1000, { tg: ["a", "b"] })]),
      group("b", [row("m", 1000, { tg: ["a", "b"] })]),
      group("", []),
    ];
    const move = planBoardMove(
      groups,
      tags,
      { rowId: "m", fromKey: "a", toKey: "", overId: null, below: false },
      { sorted: false },
    )!;
    const next = applyBoardMove(resultOf(groups), move);
    expect(idsOf(next, "a")).toEqual([]);
    expect(idsOf(next, "b")).toEqual(["m"]);
    expect(idsOf(next, "")).toEqual([]);
    expect(next.groups!.map((g) => g.count)).toEqual([0, 1, 0]);
  });

  it("returns the result untouched without groups or without the card", () => {
    const flat: QueryResult = { rows: [row("a", 1)], total: 1 };
    const move = plan({ rowId: "a", toKey: "doing" })!;
    expect(applyBoardMove(flat, move)).toBe(flat);
    const missing = resultOf([group("todo", []), group("doing", [])]);
    expect(applyBoardMove(missing, move)).toBe(missing);
  });
});

describe("undoOf", () => {
  it("puts a moved card back where it was with its old value", () => {
    const before = resultOf(board());
    const move = plan({ rowId: "b", toKey: "doing", overId: "y" })!;
    const undo = undoOf(before, move)!;
    const moved = applyBoardMove(before, move);
    const restored = applyBoardMove(moved, { ...undo, values: { st: "todo" } });
    expect(idsOf(restored, "todo")).toEqual(["a", "b", "c", "d"]);
    expect(idsOf(restored, "doing")).toEqual(["x", "y"]);
    expect(restored.groups!.map((g) => g.count)).toEqual([1, 4, 2, 0]);
    expect(restored.groups![1]!.rows![1]!.values.st).toBe("todo");
    expect(restored.groups![1]!.rows![1]!.sortIndex).toBe(2000);
  });

  it("restores a reorder inside a column", () => {
    const before = resultOf(board());
    const move = plan({ rowId: "a", overId: "d" })!;
    const undo = undoOf(before, move)!;
    const restored = applyBoardMove(applyBoardMove(before, move), undo);
    expect(idsOf(restored, "todo")).toEqual(["a", "b", "c", "d"]);
  });

  it("restores a card that had several tags", () => {
    const groups = [
      group("a", [row("m", 1000, { tg: ["a", "b"] })]),
      group("b", [row("m", 1000, { tg: ["a", "b"] })]),
      group("c", []),
    ];
    const before = resultOf(groups);
    const move = planBoardMove(
      groups,
      tags,
      { rowId: "m", fromKey: "a", toKey: "c", overId: null, below: false },
      { sorted: false },
    )!;
    const undo = undoOf(before, move)!;
    const restored = applyBoardMove(applyBoardMove(before, move), {
      ...undo,
      values: { tg: ["a", "b"] },
    });
    expect(idsOf(restored, "a")).toEqual(["m"]);
    expect(idsOf(restored, "b")).toEqual(["m"]);
    expect(idsOf(restored, "c")).toEqual([]);
    expect(restored.groups!.map((g) => g.count)).toEqual([1, 1, 0]);
  });

  it("has nothing to restore when the card is not in its source column", () => {
    const move = plan({ rowId: "a", toKey: "doing", overId: "y" })!;
    expect(undoOf(resultOf([group("todo", [])]), move)).toBeNull();
  });
});

describe("keyboard moves", () => {
  const columns: ColumnCards[] = board().map((g) => ({
    key: g.key,
    cards: (g.rows ?? []).map((r) => r.id),
  }));
  const landing = (drop: ReturnType<typeof dropForSlot>) => {
    const move = planBoardMove(board(), status, drop, { sorted: false });
    if (!move) return null;
    const after = applyBoardMove(resultOf(board()), move);
    return Object.fromEntries(
      (after.groups ?? []).map((g) => [g.key, (g.rows ?? []).map((r) => r.id)]),
    );
  };

  it("starts where the card is", () => {
    expect(homeSlot(columns, "c", "todo")).toEqual({ columnKey: "todo", index: 2 });
    expect(homeSlot(columns, "zz", "todo")).toBeNull();
  });

  it("steps up and down its own column and stops at the ends", () => {
    const at = homeSlot(columns, "b", "todo")!;
    expect(nextSlot(columns, "b", at, "up")).toEqual({ columnKey: "todo", index: 0 });
    expect(nextSlot(columns, "b", { columnKey: "todo", index: 0 }, "up")).toBeNull();
    expect(nextSlot(columns, "b", { columnKey: "todo", index: 3 }, "down")).toBeNull();
  });

  it("jumps sideways at the same height, or to the end of a shorter column", () => {
    const at = homeSlot(columns, "d", "todo")!;
    expect(nextSlot(columns, "d", at, "right")).toEqual({ columnKey: "doing", index: 2 });
    expect(nextSlot(columns, "d", { columnKey: "doing", index: 2 }, "right")).toEqual({
      columnKey: "done",
      index: 0,
    });
    expect(nextSlot(columns, "d", { columnKey: "done", index: 0 }, "right")).toBeNull();
    expect(nextSlot(columns, "n1", { columnKey: "", index: 0 }, "left")).toBeNull();
  });

  it("drops where the slot says, in its own column", () => {
    expect(
      landing(dropForSlot(columns, "a", "todo", { columnKey: "todo", index: 2 }))?.todo,
    ).toEqual(["b", "c", "a", "d"]);
    expect(
      landing(dropForSlot(columns, "d", "todo", { columnKey: "todo", index: 0 }))?.todo,
    ).toEqual(["d", "a", "b", "c"]);
    expect(landing(dropForSlot(columns, "b", "todo", { columnKey: "todo", index: 1 }))).toBeNull();
  });

  it("drops where the slot says, in another column", () => {
    expect(
      landing(dropForSlot(columns, "a", "todo", { columnKey: "doing", index: 0 }))?.doing,
    ).toEqual(["a", "x", "y"]);
    expect(
      landing(dropForSlot(columns, "a", "todo", { columnKey: "doing", index: 1 }))?.doing,
    ).toEqual(["x", "a", "y"]);
    expect(
      landing(dropForSlot(columns, "a", "todo", { columnKey: "doing", index: 2 }))?.doing,
    ).toEqual(["x", "y", "a"]);
    expect(
      landing(dropForSlot(columns, "a", "todo", { columnKey: "done", index: 0 }))?.done,
    ).toEqual(["a"]);
  });
});
