import {
  MARQUEE_REACH,
  type MarqueeRow,
  autoScrollStep,
  intersects,
  leavesBlock,
  pickBlocks,
  reachContent,
  rectFromPoints,
  sameIds,
} from "@/editor/block-marquee";
import { describe, expect, it } from "vitest";

const bounds = { left: 100, right: 800 };

const row = (id: string, top: number, parent: string | null = null, left = 100, right = 800) =>
  ({ id, parent, left, right, top, bottom: top + 24 }) satisfies MarqueeRow;

const page: MarqueeRow[] = [
  row("a", 0),
  row("b", 28),
  row("b1", 56, "b"),
  row("b2", 84, "b"),
  row("b2x", 112, "b2"),
  row("c", 140),
];

const columns: MarqueeRow[] = [
  row("left-1", 0, null, 100, 440),
  row("left-2", 28, null, 100, 440),
  row("right-1", 0, null, 460, 800),
  row("right-2", 28, null, 460, 800),
];

describe("text drags across blocks", () => {
  it("stays a text selection while the drag remains in its starting block", () => {
    const rect = rectFromPoints({ x: 150, y: 32 }, { x: 600, y: 48 });
    expect(leavesBlock(page, rect, "b")).toBe(false);
  });

  it("turns into block selection once the drag reaches another block", () => {
    const rect = rectFromPoints({ x: 150, y: 32 }, { x: 160, y: 60 });
    expect(leavesBlock(page, rect, "b")).toBe(true);
    expect(pickBlocks(page, rect, bounds)).toEqual(["b"]);
    const further = rectFromPoints({ x: 150, y: 32 }, { x: 160, y: 150 });
    expect(pickBlocks(page, further, bounds)).toEqual(["b", "c"]);
  });

  it("ignores grazing the next block's edge", () => {
    const rect = rectFromPoints({ x: 150, y: 4 }, { x: 160, y: 29 });
    expect(leavesBlock(page, rect, "a")).toBe(false);
  });

  it("treats a drag that starts between blocks as leaving immediately", () => {
    const rect = rectFromPoints({ x: 150, y: 25 }, { x: 160, y: 40 });
    expect(leavesBlock(page, rect, null)).toBe(true);
  });

  it("crosses into a neighbouring column", () => {
    const rect = rectFromPoints({ x: 200, y: 8 }, { x: 500, y: 12 });
    expect(leavesBlock(columns, rect, "left-1")).toBe(true);
    expect(pickBlocks(columns, rect, bounds)).toEqual(["left-1", "right-1"]);
  });
});

describe("block marquee geometry", () => {
  it("normalises a rectangle dragged in any direction", () => {
    expect(rectFromPoints({ x: 50, y: 90 }, { x: 10, y: 20 })).toEqual({
      left: 10,
      top: 20,
      right: 50,
      bottom: 90,
    });
  });

  it("only counts real overlap as an intersection", () => {
    const box = { left: 0, top: 0, right: 10, bottom: 10 };
    expect(intersects(box, { left: 5, top: 5, right: 20, bottom: 20 })).toBe(true);
    expect(intersects(box, { left: 10, top: 0, right: 20, bottom: 10 })).toBe(false);
    expect(intersects(box, { left: 0, top: 10, right: 10, bottom: 20 })).toBe(false);
    expect(intersects(box, { left: 2, top: 2, right: 4, bottom: 4 })).toBe(true);
  });

  it("reaches into the content column from either margin", () => {
    const left = reachContent({ left: 10, top: 0, right: 60, bottom: 5 }, bounds);
    expect(left.right).toBe(bounds.left + MARQUEE_REACH);
    const right = reachContent({ left: 850, top: 0, right: 900, bottom: 5 }, bounds);
    expect(right.left).toBe(bounds.right - MARQUEE_REACH);
    const inside = { left: 300, top: 0, right: 400, bottom: 5 };
    expect(reachContent(inside, bounds)).toBe(inside);
  });
});

describe("pickBlocks", () => {
  it("selects every block the rectangle crosses, in document order", () => {
    expect(pickBlocks(page, rectFromPoints({ x: 120, y: 2 }, { x: 300, y: 150 }), bounds)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("selects nested children individually when their parent is not crossed", () => {
    expect(pickBlocks(page, rectFromPoints({ x: 400, y: 60 }, { x: 420, y: 100 }), bounds)).toEqual(
      ["b1", "b2"],
    );
    expect(
      pickBlocks(page, rectFromPoints({ x: 400, y: 115 }, { x: 420, y: 150 }), bounds),
    ).toEqual(["b2x", "c"]);
  });

  it("folds children into a crossed parent", () => {
    expect(pickBlocks(page, rectFromPoints({ x: 400, y: 30 }, { x: 420, y: 120 }), bounds)).toEqual(
      ["b"],
    );
  });

  it("selects from a drag that stays in the left or right margin", () => {
    expect(pickBlocks(page, rectFromPoints({ x: 20, y: 60 }, { x: 40, y: 100 }), bounds)).toEqual([
      "b1",
      "b2",
    ]);
    expect(pickBlocks(page, rectFromPoints({ x: 880, y: 4 }, { x: 860, y: 20 }), bounds)).toEqual([
      "a",
    ]);
  });

  it("selects a single block from a horizontal drag towards it", () => {
    expect(pickBlocks(page, rectFromPoints({ x: 30, y: 150 }, { x: 70, y: 150 }), bounds)).toEqual([
      "c",
    ]);
  });

  it("keeps a margin drag to the nearest column", () => {
    expect(pickBlocks(columns, rectFromPoints({ x: 20, y: 2 }, { x: 40, y: 40 }), bounds)).toEqual([
      "left-1",
      "left-2",
    ]);
    expect(
      pickBlocks(columns, rectFromPoints({ x: 900, y: 2 }, { x: 860, y: 10 }), bounds),
    ).toEqual(["right-1"]);
    expect(
      pickBlocks(columns, rectFromPoints({ x: 500, y: 2 }, { x: 520, y: 40 }), bounds),
    ).toEqual(["right-1", "right-2"]);
    expect(
      pickBlocks(columns, rectFromPoints({ x: 300, y: 2 }, { x: 600, y: 10 }), bounds),
    ).toEqual(["left-1", "right-1"]);
  });

  it("selects nothing in the gap between blocks or past the content", () => {
    expect(pickBlocks(page, rectFromPoints({ x: 300, y: 24 }, { x: 400, y: 28 }), bounds)).toEqual(
      [],
    );
    expect(
      pickBlocks(page, rectFromPoints({ x: 300, y: 200 }, { x: 400, y: 260 }), bounds),
    ).toEqual([]);
    expect(pickBlocks([], rectFromPoints({ x: 0, y: 0 }, { x: 900, y: 900 }), bounds)).toEqual([]);
  });
});

describe("autoScrollStep", () => {
  it("does not scroll away from the edges", () => {
    expect(autoScrollStep(400, 0, 800)).toBe(0);
  });

  it("scrolls faster the closer the pointer gets to an edge", () => {
    const near = autoScrollStep(40, 0, 800);
    const nearer = autoScrollStep(10, 0, 800);
    expect(near).toBeLessThan(0);
    expect(nearer).toBeLessThan(near);
    expect(autoScrollStep(790, 0, 800)).toBeGreaterThan(autoScrollStep(760, 0, 800));
  });

  it("caps the speed once the pointer leaves the container", () => {
    expect(autoScrollStep(-200, 0, 800, 48, 20)).toBe(-20);
    expect(autoScrollStep(1200, 0, 800, 48, 20)).toBe(20);
  });

  it("shrinks the edge zone for short containers", () => {
    expect(autoScrollStep(50, 0, 100)).toBe(0);
    expect(autoScrollStep(5, 0, 100)).toBeLessThan(0);
  });
});

describe("sameIds", () => {
  it("compares selections by order and content", () => {
    expect(sameIds(["a", "b"], ["a", "b"])).toBe(true);
    expect(sameIds(["a", "b"], ["b", "a"])).toBe(false);
    expect(sameIds(["a"], ["a", "b"])).toBe(false);
    expect(sameIds([], [])).toBe(true);
  });
});

describe("pickBlocks edge tolerance", () => {
  it("ignores a block the rectangle only grazes", () => {
    const rect = rectFromPoints({ x: 40, y: 23 }, { x: 300, y: 70 });
    expect(pickBlocks(page, rect, bounds)).toEqual(["b"]);
  });

  it("still selects a block the rectangle clearly enters", () => {
    const rect = rectFromPoints({ x: 40, y: 18 }, { x: 300, y: 40 });
    expect(pickBlocks(page, rect, bounds)).toEqual(["a", "b"]);
  });
});
