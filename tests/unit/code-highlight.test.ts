import { Schema } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { describe, expect, it } from "vitest";

const { changedRanges, codeBlocksIn, resolveLanguage, styleString } = await import(
  "@/editor/code-highlight"
);

describe("code highlighting", () => {
  it("maps aliases to shiki languages and skips plain text", () => {
    expect(resolveLanguage("javascript")).toBe("javascript");
    expect(resolveLanguage("JS")).toBe("javascript");
    expect(resolveLanguage("ts")).toBe("typescript");
    expect(resolveLanguage("text")).toBeNull();
    expect(resolveLanguage("")).toBeNull();
    expect(resolveLanguage(undefined)).toBeNull();
    expect(resolveLanguage("klingon")).toBeNull();
  });

  it("serialises dual-theme token styles", () => {
    expect(styleString({ color: "#111", "--shiki-dark": "#eee" })).toBe(
      "color:#111;--shiki-dark:#eee",
    );
    expect(styleString(undefined, "#222")).toBe("color:#222");
    expect(styleString(undefined)).toBe("");
  });
});

describe("incremental code highlighting", () => {
  const schema = new Schema({
    nodes: {
      doc: { content: "block+" },
      paragraph: { group: "block", content: "text*" },
      codeBlock: {
        group: "block",
        content: "text*",
        code: true,
        attrs: { language: { default: "text" } },
      },
      text: {},
    },
  });
  const doc = schema.node("doc", null, [
    schema.node("paragraph", null, [schema.text("intro")]),
    schema.node("codeBlock", { language: "js" }, [schema.text("const a = 1")]),
    schema.node("paragraph", null, [schema.text("middle")]),
    schema.node("codeBlock", { language: "ts" }, [schema.text("let b = 2")]),
  ]);
  const first = 7;
  const second = 28;
  const touched = (tr: Transform) => [...codeBlocksIn(tr.doc, changedRanges(tr)).keys()];

  it("finds the code blocks in the document", () => {
    expect(doc.nodeAt(first)?.type.name).toBe("codeBlock");
    expect(doc.nodeAt(second)?.type.name).toBe("codeBlock");
  });

  it("only touches the code block being typed in", () => {
    expect(touched(new Transform(doc).insert(first + 3, schema.text("x")))).toEqual([first]);
    expect(touched(new Transform(doc).delete(second + 2, second + 4))).toEqual([second]);
  });

  it("touches no code block when editing text around them", () => {
    expect(touched(new Transform(doc).insert(2, schema.text("x")))).toEqual([]);
    expect(touched(new Transform(doc).insert(first + 15, schema.text("x")))).toEqual([]);
  });

  it("maps earlier steps through later ones", () => {
    const tr = new Transform(doc)
      .insert(first + 3, schema.text("xyz"))
      .insert(second + 3 + 3, schema.text("q"));
    expect(touched(tr).sort((a, b) => a - b)).toEqual([first, second + 3]);
  });

  it("notices language changes", () => {
    expect(
      touched(new Transform(doc).setNodeMarkup(second, undefined, { language: "py" })),
    ).toEqual([second]);
    expect(touched(new Transform(doc).setNodeAttribute(first, "language", "py"))).toEqual([first]);
  });
});
