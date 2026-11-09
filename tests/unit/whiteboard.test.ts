import { isId } from "@/lib/ids";
import {
  constrain,
  dragShape,
  erasedBy,
  finishStroke,
  fitView,
  hitTest,
  measureText,
  panBy,
  rectFromPoints,
  sceneBounds,
  screenToWorld,
  shapeAt,
  shapeBounds,
  shapesInRect,
  simplifyPoints,
  smoothPath,
  worldToScreen,
  wrapText,
  zoomAt,
} from "@/lib/whiteboard/geometry";
import {
  PALETTES,
  type Scene,
  type Shape,
  applySceneOp,
  inkVar,
  isColor,
  makeShape,
  newShapeId,
  nextZ,
  opWrites,
  paletteColors,
  sanitizeShape,
  sortShapes,
  stickyTint,
  tintVar,
  whiteboardBlockIds,
} from "@/lib/whiteboard/model";
import { sceneToSvg, shapeNodes } from "@/lib/whiteboard/render";
import {
  BOARD_INIT_ORIGIN,
  applyBoardOp,
  boardsFromState,
  boardsOf,
  boardsOnlyState,
  ensureBoard,
  getBoard,
  readBoard,
} from "@/lib/whiteboard/ydoc";
import { blocksToYDoc, yDocToBlocks } from "@/server/durable-objects/yjs-blocks";
import { blocksToHtml } from "@/server/export/html";
import { blocksToMarkdown } from "@/server/export/markdown";
import { attachWhiteboards } from "@/server/export/whiteboards";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";

const rect = (id: string, x: number, y: number, w = 100, h = 50, extra: Partial<Shape> = {}) =>
  makeShape({ id, type: "rect", x, y, w, h, size: 2, ...extra });

const pen = (id: string, x: number, y: number, points: number[], extra: Partial<Shape> = {}) =>
  makeShape({ id, type: "pen", x, y, points, size: 2, ...extra });

const sceneOf = (...shapes: Shape[]): Scene => Object.fromEntries(shapes.map((s) => [s.id, s]));

describe("whiteboard colours", () => {
  it("resolves colour names through theme tokens so default ink flips with the theme", () => {
    expect(inkVar("default")).toBe("var(--text-primary)");
    expect(inkVar("red")).toBe("var(--color-text-red)");
    expect(tintVar("blue")).toBe("var(--color-bg-blue)");
    // --color-bg-default is transparent in the light theme, so default fills use gray.
    expect(tintVar("default")).toBe("var(--color-bg-gray)");
    expect(stickyTint("default")).toBe("yellow");
    expect(stickyTint("pink")).toBe("pink");
  });

  it("has static light and dark palettes for exports", () => {
    const light = paletteColors(PALETTES.light);
    const dark = paletteColors(PALETTES.dark);
    expect(light.ink("default")).toBe("#37352f");
    expect(dark.ink("default")).toMatch(/255, 255, 255/);
    expect(light.ink("default")).not.toBe(dark.ink("default"));
    for (const palette of [PALETTES.light, PALETTES.dark])
      expect(Object.keys(palette.ink).sort()).toEqual(Object.keys(palette.tint).sort());
  });

  it("validates colour names", () => {
    expect(isColor("purple")).toBe(true);
    expect(isColor("brown")).toBe(false);
    expect(isColor("#fff")).toBe(false);
  });
});

describe("whiteboard shape sanitising", () => {
  it("keeps a valid shape intact", () => {
    const shape = pen("a", 1, 2, [0, 0, 10, 10], { color: "blue", z: 3 });
    expect(sanitizeShape(shape)).toEqual(shape);
  });

  it("rejects or repairs junk from the network", () => {
    expect(sanitizeShape(null)).toBeNull();
    expect(sanitizeShape({ type: "rect" })).toBeNull();
    expect(sanitizeShape({ id: "x", type: "triangle" })).toBeNull();
    expect(sanitizeShape({ id: "x", type: "pen", points: [] })).toBeNull();
    expect(sanitizeShape({ id: "x", type: "line", points: [0, 0, 1] })).toBeNull();
    const fixed = sanitizeShape(
      { type: "rect", x: "1", y: Number.NaN, w: -20, color: "#f00", size: 999, text: 5 },
      "key",
    )!;
    expect(fixed).toMatchObject({
      id: "key",
      x: 0,
      y: 0,
      w: 20,
      color: "default",
      size: 48,
      text: "",
    });
  });

  it("caps point lists and drops an odd trailing coordinate", () => {
    const many = Array.from({ length: 10_001 }, (_, i) => i);
    const shape = sanitizeShape({ id: "p", type: "pen", points: many })!;
    expect(shape.points.length).toBe(4000);
    expect(sanitizeShape({ id: "p", type: "pen", points: [1, 2, 3] })!.points).toEqual([1, 2]);
  });

  it("makes ids that can never be mistaken for file ids", () => {
    for (let i = 0; i < 50; i++) {
      const id = newShapeId();
      expect(isId(id)).toBe(false);
      expect(id).toMatch(/^s[0-9a-z]+$/);
    }
    expect(new Set(Array.from({ length: 200 }, newShapeId)).size).toBe(200);
  });
});

describe("whiteboard scene reducer", () => {
  const a = rect("a", 0, 0);
  const b = rect("b", 200, 0, 100, 50, { z: 2 });

  it("puts, moves, deletes and clears", () => {
    let scene = applySceneOp({}, { type: "put", shapes: [a, b] });
    expect(Object.keys(scene)).toEqual(["a", "b"]);
    scene = applySceneOp(scene, { type: "move", ids: ["a", "missing"], dx: 5, dy: -5 });
    expect(scene.a).toMatchObject({ x: 5, y: -5 });
    expect(scene.b).toBe(b);
    scene = applySceneOp(scene, { type: "delete", ids: ["b"] });
    expect(Object.keys(scene)).toEqual(["a"]);
    expect(applySceneOp(scene, { type: "clear" })).toEqual({});
  });

  it("returns the same scene for no-op changes", () => {
    const scene = sceneOf(a);
    expect(applySceneOp(scene, { type: "move", ids: ["a"], dx: 0, dy: 0 })).toBe(scene);
    expect(applySceneOp(scene, { type: "delete", ids: ["zzz"] })).toBe(scene);
    expect(applySceneOp({}, { type: "clear" })).toEqual({});
  });

  it("expands ops into per-shape writes", () => {
    const scene = sceneOf(a, b);
    expect(opWrites(scene, { type: "clear" })).toEqual([
      ["a", null],
      ["b", null],
    ]);
    expect(opWrites(scene, { type: "delete", ids: ["a", "nope"] })).toEqual([["a", null]]);
    const moved = opWrites(scene, { type: "move", ids: ["b"], dx: 1, dy: 2 });
    expect(moved).toEqual([["b", { ...b, x: 201, y: 2 }]]);
    expect(opWrites(scene, { type: "move", ids: ["b"], dx: 0, dy: 0 })).toEqual([]);
  });

  it("orders paint by z then id, and stacks new shapes on top", () => {
    const c = rect("c", 0, 0, 10, 10, { z: 2 });
    expect(sortShapes(sceneOf(c, b, a)).map((s) => s.id)).toEqual(["a", "b", "c"]);
    expect(nextZ(sceneOf(a, b))).toBe(3);
    expect(nextZ({})).toBe(1);
  });
});

describe("whiteboard viewport maths", () => {
  it("round-trips screen and world coordinates", () => {
    const view = { x: 100, y: -50, zoom: 2 };
    const p = { x: 37, y: 91 };
    const back = worldToScreen(view, screenToWorld(view, p));
    expect(back.x).toBeCloseTo(p.x);
    expect(back.y).toBeCloseTo(p.y);
  });

  it("zooms about the pointer and clamps", () => {
    const view = { x: 0, y: 0, zoom: 1 };
    const anchor = { x: 200, y: 100 };
    const zoomed = zoomAt(view, 2, anchor);
    expect(zoomed.zoom).toBe(2);
    const before = screenToWorld(view, anchor);
    const after = screenToWorld(zoomed, anchor);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    expect(zoomAt(view, 1000, anchor).zoom).toBe(8);
    expect(zoomAt(view, 0.0001, anchor).zoom).toBe(0.1);
  });

  it("pans in screen pixels regardless of zoom", () => {
    expect(panBy({ x: 0, y: 0, zoom: 2 }, 20, -10)).toEqual({ x: -10, y: 5, zoom: 2 });
  });

  it("fits content without zooming past 100%", () => {
    const small = fitView({ x: 0, y: 0, w: 100, h: 100 }, 800, 400);
    expect(small.zoom).toBe(1);
    const centre = screenToWorld(small, { x: 400, y: 200 });
    expect(centre.x).toBeCloseTo(50);
    expect(centre.y).toBeCloseTo(50);
    const big = fitView({ x: 0, y: 0, w: 4000, h: 1000 }, 800, 400, 0);
    expect(big.zoom).toBeCloseTo(0.2);
    expect(fitView(null, 800, 400)).toEqual({ x: -400, y: -200, zoom: 1 });
  });
});

describe("whiteboard geometry", () => {
  it("builds dragged shapes in either direction", () => {
    expect(dragShape("rect", { x: 10, y: 10 }, { x: 0, y: 30 })).toEqual({
      x: 0,
      y: 10,
      w: 10,
      h: 20,
      points: [],
    });
    expect(dragShape("arrow", { x: 10, y: 10 }, { x: 0, y: 30 })).toEqual({
      x: 10,
      y: 10,
      w: 0,
      h: 0,
      points: [0, 0, -10, 20],
    });
  });

  it("shift-constrains boxes to squares and lines to 45°", () => {
    expect(constrain({ x: 0, y: 0 }, { x: 10, y: -4 }, "box")).toEqual({ x: 10, y: -10 });
    const snapped = constrain({ x: 0, y: 0 }, { x: 10, y: 1 }, "angle");
    expect(snapped.y).toBeCloseTo(0);
    expect(snapped.x).toBeCloseTo(Math.hypot(10, 1));
  });

  it("measures bounds including stroke width", () => {
    expect(shapeBounds(rect("a", 0, 0, 100, 50, { size: 4 }))).toEqual({
      x: -2,
      y: -2,
      w: 104,
      h: 54,
    });
    expect(shapeBounds(pen("p", 10, 10, [0, 0, 20, 5], { size: 2 }))).toEqual({
      x: 9,
      y: 9,
      w: 22,
      h: 7,
    });
    expect(sceneBounds([])).toBeNull();
    expect(
      sceneBounds([rect("a", 0, 0, 10, 10, { size: 0 }), rect("b", 50, 50, 10, 10, { size: 0 })]),
    ).toEqual({
      x: 0,
      y: 0,
      w: 60,
      h: 60,
    });
  });

  it("hit-tests outlines, fills, strokes and ellipses", () => {
    const box = rect("a", 0, 0, 100, 100);
    expect(hitTest(box, { x: 0, y: 50 })).toBe(true);
    expect(hitTest(box, { x: 50, y: 50 })).toBe(false);
    expect(hitTest({ ...box, fill: true }, { x: 50, y: 50 })).toBe(true);
    expect(hitTest(box, { x: 120, y: 50 })).toBe(false);

    const stroke = pen("p", 0, 0, [0, 0, 100, 0]);
    expect(hitTest(stroke, { x: 50, y: 3 })).toBe(true);
    expect(hitTest(stroke, { x: 50, y: 20 })).toBe(false);
    expect(hitTest(pen("dot", 5, 5, [0, 0]), { x: 6, y: 6 })).toBe(true);

    const ring = makeShape({ id: "e", type: "ellipse", x: 0, y: 0, w: 100, h: 50, size: 2 });
    expect(hitTest(ring, { x: 0, y: 25 })).toBe(true);
    expect(hitTest(ring, { x: 50, y: 25 })).toBe(false);
    expect(hitTest({ ...ring, fill: true }, { x: 50, y: 25 })).toBe(true);
    expect(hitTest(ring, { x: 2, y: 2 })).toBe(false);

    const note = makeShape({ id: "n", type: "sticky", x: 0, y: 0, w: 100, h: 100 });
    expect(hitTest(note, { x: 50, y: 50 })).toBe(true);
  });

  it("finds the topmost shape under the pointer", () => {
    const below = rect("below", 0, 0, 100, 100, { fill: true, z: 1 });
    const above = rect("above", 0, 0, 100, 100, { fill: true, z: 2 });
    expect(shapeAt(sceneOf(below, above), { x: 50, y: 50 })!.id).toBe("above");
    expect(shapeAt(sceneOf(below, above), { x: 500, y: 50 })).toBeNull();
  });

  it("selects by marquee containment or touch", () => {
    const scene = sceneOf(rect("in", 10, 10, 20, 20), rect("half", 90, 10, 40, 20));
    const marquee = rectFromPoints({ x: 0, y: 0 }, { x: 100, y: 100 });
    expect(shapesInRect(scene, marquee)).toEqual(["in"]);
    expect(shapesInRect(scene, marquee, true).sort()).toEqual(["half", "in"]);
  });

  it("erases everything a fast eraser swipe crosses", () => {
    const scene = sceneOf(
      pen("left", 0, 0, [0, -50, 0, 50]),
      pen("right", 200, 0, [0, -50, 0, 50]),
      pen("far", 0, 500, [0, 0, 10, 0]),
    );
    expect(erasedBy(scene, { x: -100, y: 0 }, { x: 300, y: 0 }, 4).sort()).toEqual([
      "left",
      "right",
    ]);
  });
});

describe("whiteboard stroke smoothing", () => {
  it("simplifies collinear samples but keeps corners and endpoints", () => {
    const line = [0, 0, 1, 0, 2, 0, 3, 0, 4, 0];
    expect(simplifyPoints(line, 0.5)).toEqual([0, 0, 4, 0]);
    const corner = [0, 0, 5, 0, 10, 0, 10, 5, 10, 10];
    expect(simplifyPoints(corner, 0.5)).toEqual([0, 0, 10, 0, 10, 10]);
    expect(simplifyPoints([1, 2], 1)).toEqual([1, 2]);
  });

  it("emits a midpoint quadratic path", () => {
    expect(smoothPath([])).toBe("");
    expect(smoothPath([0, 0])).toBe("M0 0l0.01 0");
    expect(smoothPath([0, 0, 10, 0])).toBe("M0 0L10 0");
    expect(smoothPath([0, 0, 10, 0, 10, 10], 5, 5)).toBe("M5 5Q15 5 15 10L15 15");
  });

  it("stores strokes relative to their first point", () => {
    const stroke = finishStroke([100, 100, 101, 100, 102, 100, 110, 120], 0.5);
    expect(stroke.x).toBe(100);
    expect(stroke.y).toBe(100);
    expect(stroke.points.slice(0, 2)).toEqual([0, 0]);
    expect(stroke.points.at(-2)).toBe(10);
    expect(stroke.points.at(-1)).toBe(20);
  });
});

describe("whiteboard text layout", () => {
  it("wraps words to the box and splits long words", () => {
    expect(wrapText("hello world", 1000, 10)).toEqual(["hello world"]);
    const narrow = wrapText("hello world again", 40, 10);
    expect(narrow.length).toBeGreaterThan(1);
    expect(narrow.every((line) => line.length <= Math.floor(40 / 5.6))).toBe(true);
    expect(wrapText("a\n\nb", 100, 10)).toEqual(["a", "", "b"]);
    expect(wrapText("abcdefghijklmnop", 30, 10)).toEqual(["abcde", "fghij", "klmno", "p"]);
  });

  it("grows text boxes with their content", () => {
    const one = measureText("hi", 16);
    const two = measureText("hi\nthere friend", 16);
    expect(two.w).toBeGreaterThan(one.w);
    expect(two.h).toBeGreaterThan(one.h);
  });
});

describe("whiteboard rendering", () => {
  it("describes shapes with theme-aware colours", () => {
    const colors = { ink: inkVar, tint: tintVar };
    const [path] = shapeNodes(pen("p", 0, 0, [0, 0, 10, 10], { color: "green" }), colors);
    expect(path!.tag).toBe("path");
    expect(path!.attrs.stroke).toBe("var(--color-text-green)");
    const [box] = shapeNodes(rect("r", 0, 0, 10, 10, { fill: true }), colors);
    expect(box!.attrs.fill).toBe("var(--color-bg-gray)");
    const sticky = shapeNodes(
      makeShape({ id: "s", type: "sticky", x: 0, y: 0, w: 180, h: 180, text: "Ship it" }),
      colors,
    );
    expect(sticky.map((n) => n.tag)).toEqual(["rect", "text"]);
    expect(sticky[0]!.attrs.fill).toBe("var(--color-bg-yellow)");
    expect(sticky[1]!.attrs.fill).toBe("var(--text-primary)");
    expect(sticky[1]!.lines![0]!.text).toBe("Ship it");
    expect(shapeNodes(makeShape({ type: "arrow", points: [0, 0, 10, 0] }), colors)).toHaveLength(2);
  });

  it("exports an escaped standalone SVG", () => {
    expect(sceneToSvg([])).toBe("");
    const svg = sceneToSvg(
      [
        rect("r", 0, 0, 100, 50, { color: "red" }),
        makeShape({ id: "t", type: "text", x: 0, y: 80, w: 60, h: 30, text: "<b>&" }),
      ],
      { title: "Board" },
    );
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain('stroke="#d44c47"');
    expect(svg).toContain('stroke-width="2"');
    expect(svg).toContain("&lt;b&gt;&amp;");
    expect(svg).not.toContain("<b>");
    expect(svg).not.toContain("var(");
    expect(sceneToSvg([rect("r", 0, 0, 10, 10)], { theme: "dark" })).toContain(PALETTES.dark.bg);
  });
});

describe("whiteboard Yjs binding", () => {
  it("stores each shape as its own map entry and merges concurrent edits", () => {
    const one = new Y.Doc();
    const two = new Y.Doc();
    applyBoardOp(one, "block", { type: "put", shapes: [rect("a", 0, 0)] }, "me");
    Y.applyUpdate(two, Y.encodeStateAsUpdate(one));

    applyBoardOp(one, "block", { type: "move", ids: ["a"], dx: 10, dy: 0 }, "me");
    applyBoardOp(two, "block", { type: "put", shapes: [pen("b", 0, 0, [0, 0, 1, 1])] }, "them");
    Y.applyUpdate(one, Y.encodeStateAsUpdate(two));
    Y.applyUpdate(two, Y.encodeStateAsUpdate(one));

    for (const doc of [one, two]) {
      const scene = readBoard(getBoard(doc, "block"));
      expect(Object.keys(scene).sort()).toEqual(["a", "b"]);
      expect(scene.a!.x).toBe(10);
    }
  });

  it("commits a stroke as one small update", () => {
    const doc = new Y.Doc();
    ensureBoard(doc, "block");
    const updates: Uint8Array[] = [];
    doc.on("update", (u: Uint8Array) => updates.push(u));
    applyBoardOp(
      doc,
      "block",
      { type: "put", shapes: [pen("s", 0, 0, [0, 0, 5, 5, 10, 0])] },
      "me",
    );
    expect(updates).toHaveLength(1);
    expect(updates[0]!.byteLength).toBeLessThan(200);
  });

  it("does not create a board until something is written", () => {
    const doc = new Y.Doc();
    expect(applyBoardOp(doc, "block", { type: "delete", ids: ["x"] }, "me")).toBe(false);
    expect(getBoard(doc, "block")).toBeNull();
    expect(applyBoardOp(doc, "block", { type: "clear" }, "me")).toBe(false);
    expect(boardsOf(doc).size).toBe(0);
  });

  it("undoes only the local user's changes, never the board's creation", () => {
    const doc = new Y.Doc();
    const mine = { whiteboard: "block" };
    const undo = new Y.UndoManager(boardsOf(doc), {
      trackedOrigins: new Set([mine]),
      captureTimeout: 0,
    });
    applyBoardOp(doc, "block", { type: "put", shapes: [rect("mine", 0, 0)] }, mine);
    applyBoardOp(doc, "block", { type: "put", shapes: [rect("theirs", 0, 0)] }, "remote");
    applyBoardOp(doc, "block", { type: "move", ids: ["mine"], dx: 5, dy: 5 }, mine);

    undo.undo();
    expect(readBoard(getBoard(doc, "block")).mine!.x).toBe(0);
    undo.undo();
    const scene = readBoard(getBoard(doc, "block"));
    expect(Object.keys(scene)).toEqual(["theirs"]);
    expect(undo.undoStack).toHaveLength(0);
    undo.redo();
    expect(Object.keys(readBoard(getBoard(doc, "block"))).sort()).toEqual(["mine", "theirs"]);
    undo.destroy();
  });

  it("creates boards under an untracked origin", () => {
    const doc = new Y.Doc();
    const origins: unknown[] = [];
    doc.on("afterTransaction", (tr: Y.Transaction) => origins.push(tr.origin));
    applyBoardOp(doc, "block", { type: "put", shapes: [rect("a", 0, 0)] }, "me");
    expect(origins).toEqual([BOARD_INIT_ORIGIN, "me"]);
  });

  it("ignores malformed remote entries", () => {
    const doc = new Y.Doc();
    const board = ensureBoard(doc, "block");
    board.set("bad", { type: "rocket" } as any);
    board.set("ok", rect("ok", 1, 1));
    expect(Object.keys(readBoard(board))).toEqual(["ok"]);
  });
});

describe("whiteboard persistence", () => {
  const blocks = [
    { id: "intro", type: "paragraph", content: [{ type: "text", text: "Hello", styles: {} }] },
    { id: "wb", type: "whiteboard", props: { height: 520 } },
    {
      id: "parent",
      type: "bulletListItem",
      content: [],
      children: [{ id: "wb-nested", type: "whiteboard", props: {} }],
    },
  ];

  it("round-trips the block and its height through the editor document", () => {
    const round = yDocToBlocks(blocksToYDoc(blocks));
    const board = round.find((b) => b.id === "wb")!;
    expect(board.type).toBe("whiteboard");
    expect(board.props.height).toBe(520);
    expect(round[2]!.children[0]!.props.height).toBe(480);
  });

  it("finds whiteboard blocks at any depth", () => {
    expect([...whiteboardBlockIds(blocks)].sort()).toEqual(["wb", "wb-nested"]);
    expect(whiteboardBlockIds(null).size).toBe(0);
  });

  it("keeps boards in the full Yjs state, beside the document fragment", () => {
    const doc = blocksToYDoc(blocks);
    applyBoardOp(doc, "wb", { type: "put", shapes: [rect("a", 0, 0)] }, "me");
    const state = Y.encodeStateAsUpdate(doc);
    // What the Durable Object does on wake: replay the stored state into a fresh doc.
    const woken = new Y.Doc();
    Y.applyUpdate(woken, state);
    expect(Object.keys(readBoard(getBoard(woken, "wb")))).toEqual(["a"]);
    expect(yDocToBlocks(woken).map((b) => b.id)).toEqual(["intro", "wb", "parent"]);
  });

  it("copies only the boards of live whiteboard blocks for a duplicated page", () => {
    const doc = blocksToYDoc(blocks);
    applyBoardOp(doc, "wb", { type: "put", shapes: [rect("a", 0, 0)] }, "me");
    applyBoardOp(doc, "deleted-block", { type: "put", shapes: [rect("z", 0, 0)] }, "me");
    const full = Y.encodeStateAsUpdate(doc);

    const copied = boardsOnlyState(full, whiteboardBlockIds(blocks))!;
    expect(copied).toBeInstanceOf(Uint8Array);
    // The copy's Durable Object applies this, finds no document content and seeds the
    // blocks from the snapshot; boards and blocks then live side by side.
    const seeded = new Y.Doc();
    Y.applyUpdate(seeded, copied);
    expect(yDocToBlocks(seeded)).toEqual([]);
    Y.applyUpdate(seeded, Y.encodeStateAsUpdate(blocksToYDoc(blocks)));
    expect(yDocToBlocks(seeded).map((b) => b.id)).toEqual(["intro", "wb", "parent"]);
    expect([...boardsFromState(Y.encodeStateAsUpdate(seeded)).keys()]).toEqual(["wb"]);

    expect(boardsOnlyState(full, new Set(["other"]))).toBeNull();
    expect(boardsOnlyState(Y.encodeStateAsUpdate(blocksToYDoc(blocks)))).toBeNull();
  });

  it("reads stored state in every shape D1 may return, and survives junk", () => {
    const doc = new Y.Doc();
    applyBoardOp(doc, "wb", { type: "put", shapes: [rect("a", 0, 0)] }, "me");
    const bytes = Y.encodeStateAsUpdate(doc);
    expect(boardsFromState(bytes).get("wb")).toHaveLength(1);
    expect(boardsFromState(bytes.slice().buffer).get("wb")).toHaveLength(1);
    expect(boardsFromState(Array.from(bytes)).get("wb")).toHaveLength(1);
    expect(boardsFromState(null).size).toBe(0);
    expect(boardsFromState(new Uint8Array([1, 2, 3, 250, 7])).size).toBe(0);
  });
});

describe("whiteboard exports", () => {
  const state = (() => {
    const doc = new Y.Doc();
    applyBoardOp(
      doc,
      "wb",
      {
        type: "put",
        shapes: [
          rect("r", 0, 0, 100, 50),
          makeShape({ id: "n", type: "sticky", x: 0, y: 80, w: 180, h: 180, text: "Decide\nnow" }),
        ],
      },
      "me",
    );
    return Y.encodeStateAsUpdate(doc);
  })();
  const blocks = [{ id: "wb", type: "whiteboard", props: { height: 480 }, children: [] }];

  it("draws the board as an inline SVG in HTML", () => {
    const html = blocksToHtml(attachWhiteboards(blocks, state));
    expect(html).toMatch(/^<figure class="whiteboard"><svg/);
    expect(html).toContain("Decide");
    expect(blocksToHtml(blocks)).toBe('<p class="whiteboard">Whiteboard</p>');
  });

  it("lists the board's notes in Markdown", () => {
    const md = blocksToMarkdown(attachWhiteboards(blocks, state));
    expect(md).toContain("*Whiteboard*");
    expect(md).toContain("> Decide\n> now");
    expect(blocksToMarkdown(blocks)).toBe("*Whiteboard*");
  });

  it("leaves pages without whiteboards untouched", () => {
    const plain = [{ id: "p", type: "paragraph", content: [], children: [] }];
    expect(attachWhiteboards(plain, state)).toBe(plain);
  });
});
