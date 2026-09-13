import { easelSchemaWithColumns, multiColumnDropCursor } from "@/editor/schema";
import { type BlockJson, blocksToYDoc, yDocToBlocks } from "@/server/durable-objects/yjs-blocks";
import { BlockNoteEditor } from "@blocknote/core";
import { describe, expect, it } from "vitest";
import { prosemirrorToYDoc } from "y-prosemirror";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";

const block = (partial: Partial<BlockJson> & { type: string }): BlockJson => ({
  id: partial.id ?? crypto.randomUUID(),
  type: partial.type,
  props: partial.props ?? {},
  content: partial.content,
  children: partial.children ?? [],
});

const text = (value: string) => [{ type: "text", text: value, styles: {} }];

const createEditor = (doc: Y.Doc = new Y.Doc()) => {
  return BlockNoteEditor.create({
    schema: easelSchemaWithColumns as any,
    dropCursor: multiColumnDropCursor as any,
    collaboration: {
      provider: { doc, awareness: new Awareness(doc) } as any,
      fragment: doc.getXmlFragment("document"),
      user: { name: "Tester", color: "#ff0000" },
    },
    trailingBlock: true,
    animations: false,
  } as any) as any;
};

const pmSchema = createEditor().pmSchema;

const mention = (props: Record<string, any>) => ({
  type: "mention",
  props: {
    kind: "user",
    id: "",
    label: "",
    date: "",
    reminder: "",
    ...props,
  },
});

const xmlTextToJSON = (node: Y.XmlText): any[] =>
  (node.toDelta() as any[])
    .filter((op) => typeof op.insert === "string" && op.insert.length)
    .map((op) => ({ type: "text", text: op.insert }));

const xmlToJSON = (node: Y.XmlElement | Y.XmlText): any | any[] => {
  if (node instanceof Y.XmlText) return xmlTextToJSON(node);
  const content: any[] = [];
  for (let i = 0; i < node.length; i++) {
    const child = node.get(i) as Y.XmlElement | Y.XmlText;
    const converted = xmlToJSON(child);
    if (Array.isArray(converted)) content.push(...converted);
    else content.push(converted);
  }
  return {
    type: node.nodeName,
    attrs: node.getAttributes() ?? {},
    ...(content.length ? { content } : {}),
  };
};

const toProseMirrorDoc = (doc: Y.Doc) => {
  const fragment = doc.getXmlFragment("document");
  const content: any[] = [];
  for (let i = 0; i < fragment.length; i++) {
    content.push(xmlToJSON(fragment.get(i) as Y.XmlElement));
  }
  return pmSchema.nodeFromJSON({ type: "doc", content });
};

const expectValid = (doc: Y.Doc) => {
  const node = toProseMirrorDoc(doc);
  expect(() => node.check()).not.toThrow();
  return node;
};

const sample: BlockJson[] = [
  block({ type: "heading", props: { level: 1 }, content: text("Title") }),
  block({ type: "paragraph", content: text("Hello world") }),
  block({ type: "paragraph", content: [] }),
  block({ type: "divider" }),
  block({
    type: "bulletListItem",
    content: text("Parent"),
    children: [block({ type: "bulletListItem", content: text("Nested") })],
  }),
  block({
    type: "table",
    content: {
      type: "tableContent",
      rows: [{ cells: [text("a"), text("b")] }, { cells: [text("c"), text("d")] }],
    },
  }),
  block({
    type: "columnList",
    children: [
      block({
        type: "column",
        props: { width: 1 },
        children: [block({ type: "paragraph", content: text("left") })],
      }),
      block({
        type: "column",
        props: { width: 1 },
        children: [block({ type: "paragraph", content: text("right") })],
      }),
    ],
  }),
];

describe("blocksToYDoc", () => {
  it("wraps top-level blocks in a single blockGroup, as BlockNote's doc node requires", () => {
    const fragment = blocksToYDoc(sample).getXmlFragment("document");
    expect(fragment.length).toBe(1);
    expect((fragment.get(0) as Y.XmlElement).nodeName).toBe("blockGroup");
  });

  it("produces a document BlockNote's ProseMirror schema accepts", () => {
    expectValid(blocksToYDoc(sample));
  });

  it("seeds an empty document with one paragraph so blockGroup is never empty", () => {
    const doc = blocksToYDoc([]);
    const group = doc.getXmlFragment("document").get(0) as Y.XmlElement;
    expect(group.length).toBe(1);
    expect((group.get(0) as Y.XmlElement).nodeName).toBe("blockContainer");
    expectValid(doc);
  });

  it("nests table cells in a tableParagraph", () => {
    const doc = blocksToYDoc([sample[5]!]);
    const container = (doc.getXmlFragment("document").get(0) as Y.XmlElement).get(
      0,
    ) as Y.XmlElement;
    const table = container.get(0) as Y.XmlElement;
    const row = table.get(0) as Y.XmlElement;
    const cell = row.get(0) as Y.XmlElement;
    expect(table.nodeName).toBe("table");
    expect(row.nodeName).toBe("tableRow");
    expect(cell.nodeName).toBe("tableCell");
    expect((cell.get(0) as Y.XmlElement).nodeName).toBe("tableParagraph");
    expectValid(doc);
  });

  it("leaves content-less blocks empty rather than inserting a text node", () => {
    const doc = blocksToYDoc([block({ type: "divider" })]);
    const container = (doc.getXmlFragment("document").get(0) as Y.XmlElement).get(
      0,
    ) as Y.XmlElement;
    expect((container.get(0) as Y.XmlElement).length).toBe(0);
    expectValid(doc);
  });

  it("pads a columnList to the two columns the schema demands", () => {
    const doc = blocksToYDoc([
      block({
        type: "columnList",
        children: [
          block({
            type: "column",
            children: [block({ type: "paragraph", content: text("only") })],
          }),
        ],
      }),
    ]);
    const list = (doc.getXmlFragment("document").get(0) as Y.XmlElement).get(0) as Y.XmlElement;
    expect(list.nodeName).toBe("columnList");
    expect(list.length).toBe(2);
    expectValid(doc);
  });

  it("emits columnList as a blockGroup child rather than wrapping it in a blockContainer", () => {
    const group = blocksToYDoc([sample[6]!]).getXmlFragment("document").get(0) as Y.XmlElement;
    expect((group.get(0) as Y.XmlElement).nodeName).toBe("columnList");
  });
});

describe("inline content nodes", () => {
  // y-prosemirror stores inline nodes as XmlElement siblings of the text runs,
  // so reading only the XmlText children silently drops every mention.
  const paragraph = block({
    type: "paragraph",
    content: [
      ...text("Last updated "),
      mention({ kind: "date", date: "2026-09-13" }),
      ...text(" by "),
      mention({ kind: "user", id: "u1", label: "Thomas" }),
    ],
  });

  it("writes mentions as siblings of the text runs, not as XmlText embeds", () => {
    const doc = blocksToYDoc([paragraph]);
    const container = (doc.getXmlFragment("document").get(0) as Y.XmlElement).get(
      0,
    ) as Y.XmlElement;
    const content = container.get(0) as Y.XmlElement;
    const kinds = Array.from({ length: content.length }, (_, i) => {
      const child = content.get(i) as Y.XmlElement | Y.XmlText;
      return child instanceof Y.XmlText ? "text" : child.nodeName;
    });
    expect(kinds).toEqual(["text", "mention", "text", "mention"]);
    expectValid(doc);
  });

  it("round-trips mentions with their props intact", () => {
    const blocks = yDocToBlocks(blocksToYDoc([paragraph]));
    expect(blocks[0]!.content).toEqual(paragraph.content);
  });

  it("keeps mentions inside table cells", () => {
    const cell = [...text("due "), mention({ kind: "date", date: "2026-09-13" })];
    const blocks = yDocToBlocks(
      blocksToYDoc([
        block({ type: "table", content: { type: "tableContent", rows: [{ cells: [cell] }] } }),
      ]),
    );
    expect(blocks[0]!.content.rows[0]!.cells[0]).toEqual(cell);
  });

  // The live editor writes its Y.Doc through y-prosemirror, so read the shape
  // y-prosemirror itself produces rather than only the one blocksToYDoc writes.
  it("reads mentions out of a document y-prosemirror produced", () => {
    const pmDoc = pmSchema.nodeFromJSON({
      type: "doc",
      content: [
        {
          type: "blockGroup",
          content: [
            {
              type: "blockContainer",
              content: [
                {
                  type: "paragraph",
                  content: [
                    { type: "text", text: "Last updated " },
                    { type: "mention", attrs: { kind: "date", date: "2026-09-13" } },
                    { type: "text", text: " by " },
                    { type: "mention", attrs: { kind: "user", id: "u1", label: "Thomas" } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    const blocks = yDocToBlocks(prosemirrorToYDoc(pmDoc, "document"));
    const inline = (blocks[0]!.content as any[]).filter((node) => node.type === "mention");
    expect(inline).toHaveLength(2);
    expect(inline[0]!.props).toMatchObject({ kind: "date", date: "2026-09-13" });
    expect(inline[1]!.props).toMatchObject({ kind: "user", id: "u1", label: "Thomas" });
  });
});

describe("yDocToBlocks", () => {
  it("round-trips the seeded document", () => {
    const blocks = yDocToBlocks(blocksToYDoc(sample));
    expect(blocks.map((b) => b.type)).toEqual([
      "heading",
      "paragraph",
      "paragraph",
      "divider",
      "bulletListItem",
      "table",
      "columnList",
    ]);
    expect(blocks[0]!.content).toEqual(text("Title"));
    expect(blocks[3]!.content).toBeUndefined();
    expect(blocks[4]!.children[0]!.content).toEqual(text("Nested"));
    expect(blocks[5]!.content.rows[1]!.cells[1]).toEqual(text("d"));
    expect(blocks[6]!.children).toHaveLength(2);
    expect(blocks[6]!.children[0]!.children[0]!.content).toEqual(text("left"));
  });

  it("is stable across a second hydration of its own output", () => {
    const once = yDocToBlocks(blocksToYDoc(sample));
    const twice = yDocToBlocks(blocksToYDoc(once));
    expect(twice).toEqual(once);
    expectValid(blocksToYDoc(once));
  });
});
