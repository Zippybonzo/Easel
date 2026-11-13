import {
  type BlockStop,
  extendSelection,
  outermost,
  rangeSelection,
  stepSelection,
} from "@/editor/block-marquee";
import { TURN_INTO, turnIntoCombo, turnIntoFromKey } from "@/editor/turn-into";
import { describe, expect, it } from "vitest";

// a
// b
//   b1
//   b2
//     b2x
// c
const page: BlockStop[] = [
  { id: "a", parent: null },
  { id: "b", parent: null },
  { id: "b1", parent: "b" },
  { id: "b2", parent: "b" },
  { id: "b2x", parent: "b2" },
  { id: "c", parent: null },
];

describe("outermost", () => {
  it("drops blocks inside a picked block, at any depth", () => {
    expect(outermost(page, ["b", "b1", "b2x", "c"])).toEqual(["b", "c"]);
  });
  it("keeps reading order whatever order the ids come in", () => {
    expect(outermost(page, ["c", "a"])).toEqual(["a", "c"]);
  });
});

describe("stepSelection", () => {
  it("moves to the next or previous visible block", () => {
    expect(stepSelection(page, ["a"], 1)).toBe("b");
    expect(stepSelection(page, ["c"], -1)).toBe("b2x");
  });
  it("goes into a block's children, as Notion does", () => {
    expect(stepSelection(page, ["b"], 1)).toBe("b1");
  });
  it("collapses a selection of several blocks from its far end", () => {
    expect(stepSelection(page, ["a", "b"], 1)).toBe("b1");
    expect(stepSelection(page, ["b", "c"], -1)).toBe("a");
  });
  it("stays put at either end of the page", () => {
    expect(stepSelection(page, ["a"], -1)).toBeNull();
    expect(stepSelection(page, ["c"], 1)).toBeNull();
    expect(stepSelection(page, [], 1)).toBeNull();
    expect(stepSelection(page, ["gone"], 1)).toBeNull();
  });
});

describe("rangeSelection", () => {
  it("selects every block between the two ends, in either direction", () => {
    expect(rangeSelection(page, "a", "b")).toEqual(["a", "b"]);
    expect(rangeSelection(page, "c", "a")).toEqual(["a", "b", "c"]);
  });
  it("lets a parent stand for its children", () => {
    expect(rangeSelection(page, "b1", "a")).toEqual(["a", "b"]);
    expect(rangeSelection(page, "b", "b2x")).toEqual(["b"]);
  });
  it("is empty for a block that is no longer there", () => {
    expect(rangeSelection(page, "a", "gone")).toEqual([]);
  });
});

describe("extendSelection", () => {
  it("grows from the anchor", () => {
    expect(extendSelection(page, "a", "a", 1)).toEqual({ head: "b", ids: ["a", "b"] });
  });
  it("passes over children of a block that is already selected", () => {
    // From a..b, the next steps (b1, b2, b2x) are all inside b: the next change is c.
    expect(extendSelection(page, "a", "b", 1)).toEqual({ head: "c", ids: ["a", "b", "c"] });
  });
  it("shrinks when the free end comes back towards the anchor", () => {
    expect(extendSelection(page, "a", "c", -1)).toEqual({ head: "b2x", ids: ["a", "b"] });
    expect(extendSelection(page, "c", "a", 1)).toEqual({ head: "b", ids: ["b", "c"] });
  });
  it("crosses the anchor and grows the other way", () => {
    expect(extendSelection(page, "b2x", "b2x", -1)).toEqual({ head: "b2", ids: ["b2"] });
    expect(extendSelection(page, "c", "c", -1)).toEqual({ head: "b2x", ids: ["b2x", "c"] });
  });
  it("returns null at the end of the page", () => {
    expect(extendSelection(page, "a", "c", 1)).toBeNull();
    expect(extendSelection(page, "a", "a", -1)).toBeNull();
  });
});

const key = (code: string, mods: Partial<Record<"meta" | "ctrl" | "alt" | "shift", boolean>>) => ({
  code,
  metaKey: !!mods.meta,
  ctrlKey: !!mods.ctrl,
  altKey: !!mods.alt,
  shiftKey: !!mods.shift,
  isComposing: false,
});

describe("turnIntoFromKey", () => {
  it("reads Notion's ⌘⌥ digits on a Mac", () => {
    expect(turnIntoFromKey(key("Digit0", { meta: true, alt: true }), true)).toBe("Text");
    expect(turnIntoFromKey(key("Digit2", { meta: true, alt: true }), true)).toBe("Heading 2");
    expect(turnIntoFromKey(key("Digit4", { meta: true, alt: true }), true)).toBe("To-do list");
    expect(turnIntoFromKey(key("Numpad5", { meta: true, alt: true }), true)).toBe("Bulleted list");
    expect(turnIntoFromKey(key("Digit9", { meta: true, alt: true }), true)).toBe("Page");
  });
  it("reads Ctrl+Shift digits elsewhere", () => {
    expect(turnIntoFromKey(key("Digit6", { ctrl: true, shift: true }), false)).toBe(
      "Numbered list",
    );
    expect(turnIntoFromKey(key("Digit7", { ctrl: true, shift: true }), false)).toBe("Toggle list");
    expect(turnIntoFromKey(key("Digit8", { ctrl: true, shift: true }), false)).toBe("Code");
  });
  it("never takes Ctrl+Alt off a Mac, which is AltGr typing a character", () => {
    expect(turnIntoFromKey(key("Digit7", { ctrl: true, alt: true }), false)).toBeNull();
  });
  it("ignores other combinations and keys", () => {
    expect(turnIntoFromKey(key("Digit1", { meta: true, alt: true, shift: true }), true)).toBeNull();
    expect(turnIntoFromKey(key("Digit1", { meta: true }), true)).toBeNull();
    expect(turnIntoFromKey(key("KeyA", { meta: true, alt: true }), true)).toBeNull();
    expect(
      turnIntoFromKey({ ...key("Digit1", { meta: true, alt: true }), isComposing: true }, true),
    ).toBeNull();
  });
  it("names only entries the Turn into list has", () => {
    const labels = new Set([...TURN_INTO.map(([label]) => label), "Page"]);
    for (let digit = 0; digit <= 9; digit++) {
      const label = turnIntoFromKey(key(`Digit${digit}`, { meta: true, alt: true }), true);
      expect(label && labels.has(label)).toBe(true);
    }
  });
});

describe("turnIntoCombo", () => {
  it("shows the platform's combo for entries that have one", () => {
    expect(turnIntoCombo("To-do list", true)).toBe("Mod+Alt+4");
    expect(turnIntoCombo("To-do list", false)).toBe("Mod+Shift+4");
    expect(turnIntoCombo("Quote", true)).toBeUndefined();
  });
});
