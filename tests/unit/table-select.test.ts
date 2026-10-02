import type { PropertyDTO, RowDTO } from "@/database/types";
import {
  bulkEditable,
  bulkEditorOf,
  bulkPatches,
  commonValue,
  quickProperties,
} from "@/database/ui/bulk-values";
import {
  autoScrollStep,
  clipRect,
  combineSelection,
  modeOf,
  orderedSelection,
  passedThreshold,
  pickRects,
  reach,
  rectFromPoints,
  sameSelection,
  spanInBand,
} from "@/database/ui/marquee";
import { inBatches, rowActionMessage } from "@/database/ui/row-operations";
import { claimsOutside } from "@/database/ui/use-marquee";
import { toggleRowSelection } from "@/database/views/table/grid";
import { prefixOffsets } from "@/database/views/table/virtual";
import {
  type MarqueeTarget,
  claimingTarget,
  registerMarqueeTarget,
  targetInside,
} from "@/ui/marquee-targets";
import { describe, expect, it } from "vitest";

const property = (type: string, extra: Partial<PropertyDTO> = {}): PropertyDTO => ({
  id: `p_${type}`,
  databaseId: "db",
  name: type,
  type: type as PropertyDTO["type"],
  config: {},
  sortIndex: 0,
  hiddenByDefault: false,
  ...extra,
});

const row = (id: string, values: Record<string, unknown>): RowDTO => ({
  id,
  title: id,
  sortIndex: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  archived: false,
  values,
});

describe("marquee geometry", () => {
  it("normalises a rectangle drawn in any direction", () => {
    expect(rectFromPoints({ x: 30, y: 40 }, { x: 10, y: 5 })).toEqual({
      left: 10,
      top: 5,
      right: 30,
      bottom: 40,
    });
  });

  it("waits for a few pixels of movement before it counts as a drag", () => {
    expect(passedThreshold({ x: 0, y: 0 }, { x: 3, y: 2 })).toBe(false);
    expect(passedThreshold({ x: 0, y: 0 }, { x: 4, y: 3 })).toBe(true);
  });

  it("stretches a margin-only rectangle just into the content beside it", () => {
    const bounds = { left: 100, right: 500 };
    expect(reach({ left: 10, right: 60, top: 0, bottom: 10 }, bounds).right).toBe(116);
    expect(reach({ left: 600, right: 650, top: 0, bottom: 10 }, bounds).left).toBe(484);
    const inside = { left: 90, right: 200, top: 0, bottom: 10 };
    expect(reach(inside, bounds)).toBe(inside);
  });

  it("clips the drawn box to the scroll viewport", () => {
    const view = { left: 0, top: 45, right: 800, bottom: 600 };
    expect(clipRect({ left: 10, top: 0, right: 50, bottom: 100 }, view)).toEqual({
      left: 10,
      top: 45,
      right: 50,
      bottom: 100,
    });
    expect(clipRect({ left: 10, top: 0, right: 50, bottom: 40 }, view)).toBeNull();
  });
});

describe("spanInBand (virtualised rows)", () => {
  const offsets = prefixOffsets([33, 33, 33, 33, 33]);

  it("finds the rows a band covers from offsets alone", () => {
    expect(spanInBand(offsets, 40, 90)).toEqual({ start: 1, end: 3 });
    expect(spanInBand(offsets, 0, 165)).toEqual({ start: 0, end: 5 });
  });

  it("leaves out rows the band only grazes", () => {
    expect(spanInBand(offsets, 32, 34)).toEqual({ start: 0, end: 0 });
    expect(spanInBand(offsets, 31.5, 70)).toEqual({ start: 1, end: 3 });
    expect(spanInBand(offsets, 30, 70)).toEqual({ start: 0, end: 3 });
    expect(spanInBand(offsets, 65, 67.5)).toEqual({ start: 0, end: 0 });
  });

  it("clamps bands above or below the list", () => {
    expect(spanInBand(offsets, -200, 10)).toEqual({ start: 0, end: 1 });
    expect(spanInBand(offsets, 150, 9999)).toEqual({ start: 4, end: 5 });
    expect(spanInBand(offsets, 400, 500)).toEqual({ start: 0, end: 0 });
    expect(spanInBand(offsets, -50, -1)).toEqual({ start: 0, end: 0 });
    expect(spanInBand(prefixOffsets([]), 0, 100)).toEqual({ start: 0, end: 0 });
  });

  it("handles rows of mixed heights (groups, wrapped rows)", () => {
    const mixed = prefixOffsets([42, 33, 80, 33]);
    expect(spanInBand(mixed, 100, 120)).toEqual({ start: 2, end: 3 });
    expect(spanInBand(mixed, 0, 44)).toEqual({ start: 0, end: 1 });
    expect(spanInBand(mixed, 0, 46)).toEqual({ start: 0, end: 2 });
  });

  it("scales to thousands of rows without walking them all", () => {
    const many = prefixOffsets(new Array(20000).fill(33));
    expect(spanInBand(many, 33 * 15000 + 10, 33 * 15002 + 10)).toEqual({
      start: 15000,
      end: 15003,
    });
  });
});

describe("pickRects (cards)", () => {
  const cards = [
    { id: "a", rect: { left: 0, top: 0, right: 100, bottom: 50 } },
    { id: "b", rect: { left: 120, top: 0, right: 220, bottom: 50 } },
    { id: "c", rect: { left: 0, top: 60, right: 100, bottom: 110 } },
  ];

  it("selects the cards a rectangle covers", () => {
    expect(pickRects(cards, { left: 50, top: 20, right: 150, bottom: 30 })).toEqual(["a", "b"]);
    expect(pickRects(cards, { left: 10, top: 40, right: 20, bottom: 70 })).toEqual(["a", "c"]);
  });

  it("ignores a card the rectangle only touches at its edge", () => {
    expect(pickRects(cards, { left: 99, top: 0, right: 121, bottom: 10 })).toEqual([]);
  });
});

describe("selection reducers", () => {
  const base = new Set(["a", "b"]);

  it("replaces, adds with Shift, toggles with Cmd/Ctrl", () => {
    expect([...combineSelection(base, ["c"], "replace")]).toEqual(["c"]);
    expect([...combineSelection(base, ["b", "c"], "add")].sort()).toEqual(["a", "b", "c"]);
    expect([...combineSelection(base, ["b", "c"], "toggle")].sort()).toEqual(["a", "c"]);
    expect(base.size).toBe(2);
  });

  it("reads the mode from the modifiers held at the press", () => {
    expect(modeOf({ shiftKey: false, metaKey: false, ctrlKey: false })).toBe("replace");
    expect(modeOf({ shiftKey: true, metaKey: false, ctrlKey: false })).toBe("add");
    expect(modeOf({ shiftKey: false, metaKey: true, ctrlKey: false })).toBe("toggle");
    expect(modeOf({ shiftKey: true, metaKey: false, ctrlKey: true })).toBe("toggle");
  });

  it("compares selections and orders them for display", () => {
    expect(sameSelection(new Set(["a", "b"]), new Set(["b", "a"]))).toBe(true);
    expect(sameSelection(new Set(["a"]), new Set(["a", "b"]))).toBe(false);
    expect(orderedSelection(["c", "b", "a"], new Set(["a", "c", "gone"]))).toEqual(["c", "a"]);
    expect(orderedSelection(["a"], new Set())).toEqual([]);
  });

  it("shift-clicks a range of rows and toggles single rows", () => {
    const order = ["a", "b", "c", "d", "e"];
    const one = toggleRowSelection(order, new Set(), "b", null, false);
    expect([...one]).toEqual(["b"]);
    const range = toggleRowSelection(order, one, "d", "b", true);
    expect([...range].sort()).toEqual(["b", "c", "d"]);
    const off = toggleRowSelection(order, range, "c", "d", false);
    expect([...off].sort()).toEqual(["b", "d"]);
  });
});

describe("auto-scroll", () => {
  it("scrolls faster the closer the pointer gets to an edge, and past it", () => {
    expect(autoScrollStep(300, 0, 600)).toBe(0);
    expect(autoScrollStep(590, 0, 600)).toBeGreaterThan(0);
    expect(autoScrollStep(700, 0, 600)).toBe(20);
    expect(autoScrollStep(10, 0, 600)).toBeLessThan(0);
    expect(autoScrollStep(-100, 0, 600)).toBe(-20);
    expect(autoScrollStep(595, 0, 600)).toBeGreaterThan(autoScrollStep(560, 0, 600));
  });
});

describe("bulk values", () => {
  const multi = property("multi_select");
  const status = property("status");
  const person = property("person", { config: { limit: "single" } });

  it("shows what every row shares", () => {
    const rows = [row("1", { [multi.id]: ["x", "y"] }), row("2", { [multi.id]: ["y", "z"] })];
    expect(commonValue(multi, rows)).toEqual(["y"]);
    expect(
      commonValue(status, [row("1", { [status.id]: "s" }), row("2", { [status.id]: "s" })]),
    ).toBe("s");
    expect(commonValue(status, [row("1", { [status.id]: "s" }), row("2", {})])).toBeNull();
    const check = property("checkbox");
    expect(
      commonValue(check, [row("1", { [check.id]: true }), row("2", { [check.id]: false })]),
    ).toBe(false);
    expect(commonValue(check, [row("1", { [check.id]: true })])).toBe(true);
  });

  it("adds or removes one entry of a list property and keeps the rest of each row", () => {
    const rows = [row("1", { [multi.id]: ["x", "y"] }), row("2", { [multi.id]: ["y", "z"] })];
    expect(bulkPatches(multi, rows, ["y"], ["y", "w"])).toEqual([
      { pageId: "1", values: { [multi.id]: ["x", "y", "w"] } },
      { pageId: "2", values: { [multi.id]: ["y", "z", "w"] } },
    ]);
    expect(bulkPatches(multi, rows, ["y"], [])).toEqual([
      { pageId: "1", values: { [multi.id]: ["x"] } },
      { pageId: "2", values: { [multi.id]: ["z"] } },
    ]);
  });

  it("keeps a single-person property to one person", () => {
    const rows = [row("1", { [person.id]: ["u1"] }), row("2", {})];
    expect(bulkPatches(person, rows, [], ["u2"])).toEqual([
      { pageId: "1", values: { [person.id]: ["u2"] } },
      { pageId: "2", values: { [person.id]: ["u2"] } },
    ]);
  });

  it("sets other properties outright and skips rows that already match", () => {
    const rows = [row("1", { [status.id]: "done" }), row("2", { [status.id]: "todo" })];
    expect(bulkPatches(status, rows, null, "done")).toEqual([
      { pageId: "2", values: { [status.id]: "done" } },
    ]);
    expect(bulkPatches(status, [row("3", {})], null, null)).toEqual([]);
  });

  it("knows which properties it can edit and which get quick buttons", () => {
    expect(bulkEditorOf(status)).toBe("popover");
    expect(bulkEditorOf(property("text"))).toBe("field");
    expect(bulkEditorOf(property("checkbox"))).toBe("toggle");
    expect(bulkEditorOf(property("formula"))).toBeNull();
    expect(bulkEditable(property("rollup"))).toBe(false);
    expect(bulkEditable(property("date"))).toBe(true);
    const props = ["text", "status", "person", "date", "select", "multi_select", "relation"].map(
      (t) => property(t),
    );
    expect(quickProperties(props).map((p) => p.type)).toEqual([
      "status",
      "person",
      "date",
      "select",
      "multi_select",
    ]);
  });
});

describe("row operations", () => {
  it("words moves", () => {
    expect(rowActionMessage("move", 2)).toBe("Moved 2 rows");
  });

  it("runs tasks with a bounded number in flight", async () => {
    let running = 0;
    let peak = 0;
    const done: number[] = [];
    await inBatches([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 1));
      done.push(n);
      running--;
    });
    expect(peak).toBe(3);
    expect(done.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});

type FakeNode = {
  name: string;
  parent: FakeNode | null;
  top?: number;
  editor?: boolean;
  surface?: boolean;
  isConnected: boolean;
  contains: (other: FakeNode) => boolean;
  closest: (selector: string) => FakeNode | null;
  getBoundingClientRect: () => { top: number };
};

function node(name: string, parent: FakeNode | null, extra: Partial<FakeNode> = {}): FakeNode {
  const self: FakeNode = {
    name,
    parent,
    isConnected: true,
    contains: (other) => {
      for (let at: FakeNode | null = other; at; at = at.parent) if (at === self) return true;
      return false;
    },
    closest: (selector) => {
      for (let at: FakeNode | null = self; at; at = at.parent) {
        if (selector === ".bn-editor" && at.editor) return at;
        if (selector === "[data-database-surface]" && at.surface) return at;
      }
      return null;
    },
    getBoundingClientRect: () => ({ top: self.top ?? 0 }),
    ...extra,
  };
  return self;
}

describe("who owns a drag that starts outside the view", () => {
  it("claims the page margin around a full-page database, from just above it down", () => {
    const main = node("main", null);
    const surface = node("surface", main, { surface: true });
    const root = node("table", surface, { top: 200 });
    const as = (n: FakeNode) => n as unknown as HTMLElement;
    expect(claimsOutside(as(root), as(main), { x: 10, y: 300 })).toBe(true);
    expect(claimsOutside(as(root), as(main), { x: 10, y: 190 })).toBe(true);
    expect(claimsOutside(as(root), as(main), { x: 10, y: 100 })).toBe(false);
    expect(claimsOutside(as(root), as(root), { x: 10, y: 300 })).toBe(false);
  });

  it("inside a page editor it claims only the database's own empty space", () => {
    const main = node("main", null);
    const editor = node("editor", main, { editor: true });
    const surface = node("surface", editor, { surface: true });
    const root = node("table", surface, { top: 200 });
    const as = (n: FakeNode) => n as unknown as HTMLElement;
    expect(claimsOutside(as(root), as(main), { x: 10, y: 300 })).toBe(false);
    expect(claimsOutside(as(root), as(surface), { x: 10, y: 300 })).toBe(true);
  });

  it("lets the editor find targets outside itself and inline ones inside a block", () => {
    const page = node("page", null);
    const editor = node("editor", page);
    const block = node("block", editor);
    const inline = node("inline", block);
    const below = node("below", page);
    const make = (element: FakeNode, claims: boolean): MarqueeTarget => ({
      element: element as unknown as HTMLElement,
      claims: () => claims,
      preview: () => {},
      commit: () => {},
      cancel: () => {},
    });
    const inlineTarget = make(inline, true);
    const belowTarget = make(below, true);
    const off = [registerMarqueeTarget(inlineTarget), registerMarqueeTarget(belowTarget)];
    const as = (n: FakeNode) => n as unknown as Element;
    expect(claimingTarget({ x: 0, y: 0 }, as(page), as(editor))).toBe(belowTarget);
    expect(targetInside(as(block))).toBe(inlineTarget);
    for (const unregister of off) unregister();
    expect(claimingTarget({ x: 0, y: 0 }, as(page), as(editor))).toBeNull();
    expect(targetInside(as(block))).toBeNull();
  });
});
