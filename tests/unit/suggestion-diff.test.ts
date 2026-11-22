import { diffBlocks, inlineDiffable, inlineText } from "@/suggestions/block-diff";
import { tokenize, wordDiff } from "@/suggestions/word-diff";
import { describe, expect, it } from "vitest";

const p = (id: string, text: string, children: any[] = []) => ({
  id,
  type: "paragraph",
  props: {},
  content: [{ type: "text", text, styles: {} }],
  children,
});

describe("wordDiff", () => {
  it("marks only the word that changed", () => {
    expect(wordDiff("the cat sat", "the dog sat")).toEqual([
      { type: "eq", text: "the " },
      { type: "del", text: "cat" },
      { type: "ins", text: "dog" },
      { type: "eq", text: " sat" },
    ]);
  });

  it("joins neighbouring changes into one phrase", () => {
    expect(wordDiff("a quick brown fox", "a slow red fox")).toEqual([
      { type: "eq", text: "a " },
      { type: "del", text: "quick brown" },
      { type: "ins", text: "slow red" },
      { type: "eq", text: " fox" },
    ]);
  });

  it("handles adding to the end and empty sides", () => {
    expect(wordDiff("Hello", "Hello, world")).toEqual([
      { type: "eq", text: "Hello" },
      { type: "ins", text: ", world" },
    ]);
    expect(wordDiff("", "new")).toEqual([{ type: "ins", text: "new" }]);
    expect(wordDiff("old", "")).toEqual([{ type: "del", text: "old" }]);
  });

  it("reassembles both sides exactly", () => {
    const before = "Ship the first draft by Friday, then collect feedback.";
    const after = "Ship a rough draft by Thursday and collect feedback in comments.";
    const ops = wordDiff(before, after)!;
    expect(
      ops
        .filter((o) => o.type !== "ins")
        .map((o) => o.text)
        .join(""),
    ).toBe(before);
    expect(
      ops
        .filter((o) => o.type !== "del")
        .map((o) => o.text)
        .join(""),
    ).toBe(after);
  });

  it("keeps words with apostrophes and accents whole", () => {
    expect(tokenize("don’t café")).toEqual(["don’t", " ", "café"]);
  });
});

describe("diffBlocks", () => {
  it("finds rewrites, removals and additions by id", () => {
    const live = [p("a", "one"), p("b", "two"), p("c", "three")];
    const mine = [p("a", "one!"), p("x", "new"), p("y", "newer"), p("c", "three")];
    const drafts = diffBlocks(live, mine);
    expect(drafts.map((d) => [d.op, d.key])).toEqual([
      ["replace", "a"],
      ["delete", "b"],
      ["insert", "x"],
    ]);
    const insert = drafts.find((d) => d.op === "insert")!;
    expect(insert.anchorId).toBe("a");
    expect(insert.placement).toBe("after");
    expect((insert.after as any[]).map((b) => b.id)).toEqual(["x", "y"]);
  });

  it("anchors an addition at the top before the first block, and inside a parent", () => {
    expect(diffBlocks([p("a", "one")], [p("n", "first"), p("a", "one")])[0]).toMatchObject({
      op: "insert",
      anchorId: "a",
      placement: "before",
    });
    expect(diffBlocks([p("a", "one")], [p("a", "one", [p("k", "kid")])])[0]).toMatchObject({
      op: "insert",
      anchorId: "a",
      placement: "child",
    });
  });

  it("brings a new block's children along and removes a removed block's with it", () => {
    const drafts = diffBlocks([p("a", "one", [p("b", "kid")])], [p("n", "new", [p("m", "kid")])]);
    expect(drafts.map((d) => [d.op, d.key])).toEqual([
      ["delete", "a"],
      ["insert", "n"],
    ]);
    expect((drafts[1]!.after as any[])[0].children[0].id).toBe("m");
  });

  it("ignores a block whose own content didn't change when its children did", () => {
    const drafts = diffBlocks([p("a", "one", [p("b", "kid")])], [p("a", "one", [p("b", "kid!")])]);
    expect(drafts.map((d) => d.key)).toEqual(["b"]);
  });
});

describe("inline text", () => {
  it("counts a mention as one character, as the editor does", () => {
    expect(
      inlineText([
        { type: "text", text: "Hi ", styles: {} },
        { type: "mention", props: { id: "u" } },
        { type: "link", href: "x", content: [{ type: "text", text: "doc", styles: {} }] },
      ]),
    ).toBe("Hi ￼doc");
  });

  it("only diffs text in place when the block's kind and settings stay", () => {
    expect(inlineDiffable(p("a", "x"), p("a", "y"))).toBe(true);
    expect(inlineDiffable(p("a", "x"), { ...p("a", "x"), type: "heading" })).toBe(false);
  });
});
