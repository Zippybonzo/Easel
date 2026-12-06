import { easelSchemaWithColumns } from "@/editor/schema";
import {
  EASEL_BLOCK_SCHEMA,
  coerceProp,
  describeSchema,
  normaliseBlocks,
} from "@/lib/block-schema";
import { BlockNoteEditor } from "@blocknote/core";
import { describe, expect, it } from "vitest";

const live = describeSchema(easelSchemaWithColumns as any);

const create = (initialContent: unknown[]) =>
  BlockNoteEditor.create({
    schema: easelSchemaWithColumns as any,
    initialContent: initialContent as any,
  } as any) as any;

describe("block schema manifest", () => {
  it("matches the editor schema exactly, so the server can never drift from it", () => {
    expect(EASEL_BLOCK_SCHEMA).toEqual(live);
  });

  it("knows which blocks carry no inline content", () => {
    const none = Object.entries(live.blocks)
      .filter(([, spec]) => spec.group === "blockContent" && spec.content === "none")
      .map(([type]) => type);
    expect(none).toContain("image");
    expect(none).toContain("equation");
    expect(none).not.toContain("paragraph");
  });
});

describe("coerceProp", () => {
  it("coerces by declared type rather than by what the string looks like", () => {
    expect(coerceProp({ type: "boolean", default: false }, "false")).toBe(false);
    expect(coerceProp({ type: "number", default: 1 }, "2")).toBe(2);
    expect(coerceProp({ type: "string", default: "" }, "2")).toBe("2");
    expect(coerceProp({ type: "string", default: "" }, 2)).toBe("2");
    expect(coerceProp({ type: "string", default: "[]" }, [{ a: 1 }])).toBe('[{"a":1}]');
  });

  it("falls back to the default for values outside the allowed set", () => {
    expect(coerceProp({ type: "number", default: 1, values: [1, 2, 3] }, 7)).toBe(1);
    expect(coerceProp({ type: "boolean", default: true }, "maybe")).toBe(true);
  });
});

describe("normaliseBlocks for read-only rendering", () => {
  const hostile = [
    null,
    "a string",
    42,
    { type: 7 },
    {
      id: "raw-marks",
      type: "paragraph",
      content: [
        { type: "text", text: "bold", styles: { bold: {} } },
        { type: "text", text: "red", styles: { textColor: { stringValue: "red" } } },
        { type: "text", text: "commented", styles: { "comment--AbCd1234": { threadId: "t1" } } },
        { type: "text", text: "unknown", styles: { highlight: true, bold: "true" } },
        { type: "hardBreak" },
        { type: "sparkle", text: "odd inline" },
        { type: "mention", props: { kind: "nope", id: 5 } },
      ],
    },
    {
      id: "typed",
      type: "checkListItem",
      props: { checked: "false", colour: "x" },
      content: "todo",
    },
    {
      id: "heading",
      type: "heading",
      props: { level: "9" },
      content: [{ type: "text", text: "H" }],
    },
    { id: "kanban", type: "kanban", props: {}, children: [{ type: "paragraph", content: "kept" }] },
    { id: "unknown-inline", type: "widget", content: [{ type: "text", text: "rescued" }] },
    { id: "empty-table", type: "table", content: { type: "tableContent", rows: [] } },
    {
      id: "legacy-table",
      type: "table",
      content: {
        type: "tableContent",
        rows: [{ cells: [[{ type: "text", text: "a" }], "b", null] }],
      },
    },
    {
      id: "lonely-columns",
      type: "columnList",
      children: [{ type: "column", children: [{ type: "paragraph", content: "only column" }] }],
    },
    { id: "stray-column", type: "column", children: [{ type: "paragraph", content: "stray" }] },
    {
      id: "nested-columns",
      type: "columnList",
      children: [
        {
          type: "column",
          children: [
            {
              type: "columnList",
              children: [
                { type: "column", children: [{ type: "paragraph", content: "inner a" }] },
                { type: "column", children: [{ type: "paragraph", content: "inner b" }] },
              ],
            },
          ],
        },
        { type: "column", children: [] },
      ],
    },
  ];

  it("turns snapshot junk into blocks BlockNoteEditor.create accepts", () => {
    const blocks = normaliseBlocks(hostile, live);
    expect(blocks.length).toBeGreaterThan(0);
    expect(() => create(blocks)).not.toThrow();
  });

  it("keeps the text while dropping what the schema cannot represent", () => {
    const blocks = normaliseBlocks(hostile, live);
    const byId = Object.fromEntries(blocks.map((block) => [block.id, block]));
    expect(byId["raw-marks"]!.content).toEqual([
      { type: "text", text: "bold", styles: { bold: true } },
      { type: "text", text: "red", styles: { textColor: "red" } },
      { type: "text", text: "commented", styles: {} },
      { type: "text", text: "unknown\n", styles: { bold: true } },
      { type: "text", text: "odd inline", styles: {} },
      {
        type: "mention",
        props: {
          kind: "user",
          id: "5",
          label: "",
          date: "",
          reminder: "",
          remindUser: "",
          url: "",
          threadId: "",
        },
      },
    ]);
    expect(byId.typed!.props.checked).toBe(false);
    expect(byId.typed!.props).not.toHaveProperty("colour");
    expect(byId.heading!.props.level).toBe(1);
    expect(byId["unknown-inline"]!.type).toBe("paragraph");
    const text = JSON.stringify(blocks);
    for (const kept of ["kept", "rescued", "only column", "stray", "inner a", "inner b"])
      expect(text).toContain(kept);
  });

  it("gives every table at least one cell and every cell the canonical shape", () => {
    const blocks = normaliseBlocks(hostile, live);
    const empty = blocks.find((block) => block.id === "empty-table")!;
    expect(empty.content.rows).toHaveLength(1);
    const legacy = blocks.find((block) => block.id === "legacy-table")!;
    expect(legacy.content.rows[0].cells.map((cell: any) => cell.type)).toEqual([
      "tableCell",
      "tableCell",
      "tableCell",
    ]);
    expect(legacy.content.columnWidths).toEqual([undefined, undefined, undefined]);
  });

  it("returns nothing for input that is not a block list", () => {
    expect(normaliseBlocks(undefined, live)).toEqual([]);
    expect(normaliseBlocks({ type: "paragraph" }, live)).toEqual([]);
  });
});
