import { DIFF_STYLE, type DiffBlock, diffDocuments, diffInline, diffText } from "@/ui/history/diff";
import { describe, expect, it } from "vitest";

const text = (value: string, styles: Record<string, true | string> = {}) => ({
  type: "text",
  text: value,
  styles,
});

const block = (
  id: string,
  content: string | any[] | Record<string, any> | undefined,
  options: { type?: string; props?: Record<string, unknown>; children?: DiffBlock[] } = {},
): DiffBlock => ({
  id,
  type: options.type ?? "paragraph",
  props: options.props ?? {},
  ...(content === undefined
    ? {}
    : { content: typeof content === "string" ? [text(content)] : content }),
  children: options.children ?? [],
});

const marked = (content: any[], mark: "ins" | "del") =>
  content
    .flatMap((node) => (node.type === "link" ? node.content : [node]))
    .filter((node) => node.styles?.[DIFF_STYLE] === mark)
    .map((node) => node.text)
    .join("|");

describe("diffInline", () => {
  it("marks inserted and deleted words", () => {
    const { content, changed } = diffInline([text("The quick fox")], [text("The slow fox")]);
    expect(changed).toBe(true);
    expect(marked(content, "del")).toBe("quick");
    expect(marked(content, "ins")).toBe("slow");
    expect(content.map((n) => n.text).join("")).toBe("The quickslow fox");
  });

  it("keeps the current formatting and reports formatting-only edits", () => {
    const result = diffInline([text("bold me")], [text("bold", { bold: true }), text(" me")]);
    expect(result.changed).toBe(true);
    expect(marked(result.content, "ins")).toBe("");
    expect(result.content[0]).toEqual(text("bold", { bold: true }));
  });

  it("reports no change for identical content", () => {
    const content = [
      text("Same "),
      { type: "link", href: "https://a.test", content: [text("link")] },
    ];
    const result = diffInline(content, structuredClone(content));
    expect(result.changed).toBe(false);
    expect(result.content).toEqual(content);
  });

  it("keeps links around inserted text", () => {
    const { content } = diffInline(
      [{ type: "link", href: "https://a.test", content: [text("docs")] }],
      [{ type: "link", href: "https://a.test", content: [text("the docs")] }],
    );
    expect(content).toHaveLength(1);
    expect(content[0].type).toBe("link");
    expect(marked(content, "ins")).toBe("the ");
  });

  it("treats mentions as atoms and shows a removed one as struck text", () => {
    const mention = (id: string, label: string) => ({
      type: "mention",
      props: { kind: "page", id, label },
    });
    const { content, changed } = diffInline(
      [text("See "), mention("p1", "Roadmap")],
      [text("See "), mention("p2", "Plan")],
    );
    expect(changed).toBe(true);
    expect(content.some((n) => n.type === "mention" && n.props.id === "p2")).toBe(true);
    expect(content.some((n) => n.type === "mention" && n.props.id === "p1")).toBe(false);
    expect(marked(content, "del")).toBe("Roadmap");
  });

  it("never splits an emoji", () => {
    const { content } = diffInline([text("Launch 🚀 today")], [text("Launch 🎉 today")]);
    expect(marked(content, "del")).toBe("🚀");
    expect(marked(content, "ins")).toBe("🎉");
  });
});

describe("diffDocuments", () => {
  it("marks added, removed and edited blocks in document order", () => {
    const previous = [block("a", "Alpha"), block("b", "Beta"), block("c", "Gamma")];
    const current = [block("a", "Alpha"), block("c", "Gamma ray"), block("d", "Delta")];
    const diff = diffDocuments(previous, current);
    expect(diff.blocks.map((b) => b.id)).toEqual(["a", "b", "c", "d"]);
    expect(diff.changes).toEqual({ b: "removed", c: "changed", d: "added" });
    expect(diff.counts).toEqual({ added: 1, removed: 1, changed: 1 });
    expect(marked(diff.blocks[1]!.content, "del")).toBe("Beta");
    expect(marked(diff.blocks[2]!.content, "ins")).toBe(" ray");
    expect(marked(diff.blocks[3]!.content, "ins")).toBe("Delta");
  });

  it("reports nothing for identical documents", () => {
    const doc = [block("a", "One", { children: [block("b", "Two")] })];
    const diff = diffDocuments(doc, structuredClone(doc));
    expect(diff.changes).toEqual({});
    expect(diff.blocks).toEqual(doc);
  });

  it("shows a moved block once, at its new position", () => {
    const previous = [block("a", "A"), block("b", "B"), block("c", "C")];
    const current = [block("c", "C"), block("a", "A"), block("b", "B")];
    const diff = diffDocuments(previous, current);
    expect(diff.blocks.map((b) => b.id)).toEqual(["c", "a", "b"]);
    expect(diff.changes).toEqual({});
  });

  it("follows blocks that were indented under another block", () => {
    const previous = [block("a", "Parent"), block("b", "Child")];
    const current = [block("a", "Parent", { children: [block("b", "Child edited")] })];
    const diff = diffDocuments(previous, current);
    expect(diff.blocks.map((b) => b.id)).toEqual(["a"]);
    expect(diff.blocks[0]!.children.map((b) => b.id)).toEqual(["b"]);
    expect(diff.changes).toEqual({ b: "changed" });
  });

  it("keeps the children of a removed block with it", () => {
    const previous = [
      block("t", "Toggle", { type: "toggleListItem", children: [block("x", "Inside")] }),
      block("z", "After"),
    ];
    const current = [block("z", "After")];
    const diff = diffDocuments(previous, current);
    expect(diff.blocks.map((b) => b.id)).toEqual(["t", "z"]);
    expect(diff.blocks[0]!.children.map((b) => b.id)).toEqual(["x"]);
    expect(diff.changes).toEqual({ t: "removed", x: "removed" });
  });

  it("flags prop and type changes on blocks without text", () => {
    const previous = [
      block("todo", "Ship it", { type: "checkListItem", props: { checked: false } }),
      block("img", undefined, { type: "image", props: { url: "/a.png" } }),
      block("h", "Title", { type: "paragraph" }),
    ];
    const current = [
      block("todo", "Ship it", { type: "checkListItem", props: { checked: true } }),
      block("img", undefined, { type: "image", props: { url: "/b.png" } }),
      block("h", "Title", { type: "heading", props: { level: 2 } }),
    ];
    expect(diffDocuments(previous, current).changes).toEqual({
      todo: "changed",
      img: "changed",
      h: "changed",
    });
  });

  it("diffs table cells when the shape is unchanged", () => {
    const table = (cells: string[][]) => ({
      type: "tableContent",
      columnWidths: [],
      rows: cells.map((row) => ({
        cells: row.map((cell) => ({ type: "tableCell", content: [text(cell)], props: {} })),
      })),
    });
    const previous = [block("t", table([["a", "b"]]), { type: "table" })];
    const current = [block("t", table([["a", "beta"]]), { type: "table" })];
    const diff = diffDocuments(previous, current);
    expect(diff.changes).toEqual({ t: "changed" });
    const cell = diff.blocks[0]!.content.rows[0].cells[1];
    expect(marked(cell.content, "ins")).toBe("eta");
  });

  it("does not mark column layout containers themselves", () => {
    const columns = (width: number) => [
      block("list", undefined, {
        type: "columnList",
        children: [
          block("c1", undefined, { type: "column", props: { width }, children: [block("p", "x")] }),
          block("c2", undefined, { type: "column", children: [block("q", "y")] }),
        ],
      }),
    ];
    expect(diffDocuments(columns(1), columns(2)).changes).toEqual({});
  });
});

describe("diffText", () => {
  it("splits a title into kept, inserted and deleted pieces", () => {
    expect(diffText("Project plan", "Project roadmap")).toEqual([
      { text: "Project " },
      { text: "plan", mark: "del" },
      { text: "roadmap", mark: "ins" },
    ]);
  });

  it("returns the text unchanged when nothing differs", () => {
    expect(diffText("Same", "Same")).toEqual([{ text: "Same" }]);
    expect(diffText("", "")).toEqual([]);
  });
});
