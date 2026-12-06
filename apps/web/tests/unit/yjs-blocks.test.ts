import { EaselThreadStore } from "@/editor/comments-store";
import { easelSchemaWithColumns, multiColumnDropCursor } from "@/editor/schema";
import { EASEL_BLOCK_SCHEMA, type PropSchema } from "@/lib/block-schema";
import {
  type BlockJson,
  blocksToPlainText,
  blocksToYDoc,
  extractBlockIndex,
  fileIdsInUpdate,
  repairYDoc,
  yDocToBlocks,
} from "@/server/durable-objects/yjs-blocks";
import { BlockNoteEditor, blockToNode, docToBlocks } from "@blocknote/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prosemirrorToYDoc, yXmlFragmentToProseMirrorRootNode } from "y-prosemirror";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";

const block = (partial: Partial<BlockJson> & { type: string }): BlockJson => ({
  id: partial.id ?? crypto.randomUUID(),
  type: partial.type,
  props: partial.props ?? {},
  content: partial.content,
  children: partial.children ?? [],
});

const text = (value: string, styles: Record<string, any> = {}) => [
  { type: "text", text: value, styles },
];

beforeAll(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status: 500 })),
  );
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const createEditor = (doc: Y.Doc = new Y.Doc()) => {
  return BlockNoteEditor.create({
    schema: easelSchemaWithColumns as any,
    dropCursor: multiColumnDropCursor as any,
    collaboration: {
      provider: { doc, awareness: new Awareness(doc) } as any,
      fragment: doc.getXmlFragment("document"),
      user: { name: "Tester", color: "#ff0000" },
    },
    comments: { threadStore: new EaselThreadStore("page1", "user1") as any },
    resolveUsers: async () => [],
    trailingBlock: true,
    animations: false,
  } as any) as any;
};

const pmSchema = createEditor().pmSchema;

const toPmDoc = (blocks: any[]) =>
  pmSchema.nodes.doc.create(
    null,
    pmSchema.nodes.blockGroup.create(
      null,
      blocks.map((b) => blockToNode(b, pmSchema)),
    ),
  );

const editorView = (doc: Y.Doc) =>
  yXmlFragmentToProseMirrorRootNode(doc.getXmlFragment("document"), pmSchema);

const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const createdFrom = (blocks: unknown[]) =>
  (
    BlockNoteEditor.create({
      schema: easelSchemaWithColumns as any,
      initialContent: json(blocks) as any,
    } as any) as any
  ).document;

const shape = (node: Y.XmlElement | Y.XmlText | Y.XmlFragment): any => {
  if (node instanceof Y.XmlText) return { text: node.toDelta() };
  return {
    name: node instanceof Y.XmlElement ? node.nodeName : "fragment",
    attrs: node instanceof Y.XmlElement ? node.getAttributes() : {},
    children: node.toArray().map((child) => shape(child as Y.XmlElement)),
  };
};

const mention = (props: Record<string, any>) => ({
  type: "mention",
  props: {
    kind: "user",
    id: "",
    label: "",
    date: "",
    reminder: "",
    remindUser: "",
    url: "",
    threadId: "",
    ...props,
  },
});

const richInline = [
  { type: "text", text: "Plain ", styles: {} },
  { type: "text", text: "bold", styles: { bold: true } },
  { type: "text", text: " mixed", styles: { italic: true, underline: true, strike: true } },
  { type: "text", text: " coloured", styles: { textColor: "red", backgroundColor: "yellow" } },
  { type: "text", text: " code", styles: { code: true } },
  {
    type: "link",
    href: "https://example.com/a",
    content: [
      { type: "text", text: "a link", styles: {} },
      { type: "text", text: " bold link", styles: { bold: true } },
    ],
  },
  { type: "text", text: " line one\nline two ", styles: {} },
  mention({ kind: "page", id: "01J0000000000000000000PAGE", label: "Linked page" }),
  { type: "text", text: " by ", styles: {} },
  mention({ kind: "user", id: "u1", label: "Thomas" }),
  mention({ kind: "date", date: "2026-09-13", reminder: "1d" }),
  { type: "inlineEquation", props: { latex: "2" } },
  { type: "text", text: " end", styles: { italic: true } },
];

const sampleValue = (name: string, spec: PropSchema[string]) => {
  if (spec.values?.length) {
    const other = [...spec.values].reverse().find((value) => value !== spec.default);
    return other ?? spec.values[0];
  }
  if (name === "textColor") return "red";
  if (name === "backgroundColor") return "blue";
  if (spec.type === "boolean") return !(spec.default ?? false);
  if (spec.type === "number") return Number(spec.default ?? 2) + 318;
  return `${name} value`;
};

const sampleProps = (spec: PropSchema) =>
  Object.fromEntries(Object.entries(spec).map(([name, prop]) => [name, sampleValue(name, prop)]));

const blockSchema = (easelSchemaWithColumns as any).blockSchema as Record<
  string,
  { content: string; propSchema: Record<string, unknown> }
>;
const STRUCTURAL = new Set(["column", "columnList", "tabs", "tab"]);
const contentTypes = Object.entries(blockSchema).filter(([type]) => !STRUCTURAL.has(type));

const tableContent = {
  type: "tableContent",
  headerRows: 1,
  headerCols: 1,
  columnWidths: [120, undefined, 80],
  rows: [
    {
      cells: [
        {
          type: "tableCell",
          content: text("Header", { bold: true }),
          props: { backgroundColor: "blue", textColor: "red", textAlignment: "center" },
        },
        { type: "tableCell", content: text("Second\nline"), props: { textAlignment: "right" } },
        { type: "tableCell", content: [mention({ kind: "page", id: "P1", label: "In table" })] },
      ],
    },
    {
      cells: [
        { type: "tableCell", content: text("row header") },
        {
          type: "tableCell",
          content: [
            ...text("link: "),
            { type: "link", href: "https://x.test", content: text("x") },
          ],
          props: { backgroundColor: "yellow" },
        },
        { type: "tableCell", content: [] },
      ],
    },
  ],
};

const spannedTable = {
  type: "tableContent",
  columnWidths: [100, 50, undefined],
  rows: [
    {
      cells: [
        { type: "tableCell", content: text("wide"), props: { colspan: 2 } },
        { type: "tableCell", content: text("narrow") },
      ],
    },
    { cells: [{ type: "tableCell", content: text("a") }, "b", "c"] },
  ],
};

const contentFor = (type: string, kind: string) => {
  if (kind === "table") return tableContent;
  if (kind !== "inline") return undefined;
  if (type === "codeBlock") return text("const a = 1;\nconst b = 2;");
  return richInline;
};

const representative = (type: string, withProps: boolean): any => {
  const spec = EASEL_BLOCK_SCHEMA.blocks[type]!;
  return {
    id: `${type}-${withProps ? "styled" : "plain"}`,
    type,
    props: withProps ? sampleProps(spec.props) : {},
    content: contentFor(type, blockSchema[type]!.content),
    children: [
      {
        id: `${type}-${withProps ? "styled" : "plain"}-child`,
        type: "bulletListItem",
        content: text("nested child"),
        children: [
          {
            id: `${type}-${withProps ? "styled" : "plain"}-grandchild`,
            type: "paragraph",
            content: text("deeper"),
          },
        ],
      },
    ],
  };
};

const columns = {
  id: "columns",
  type: "columnList",
  children: [
    {
      id: "column-left",
      type: "column",
      props: { width: 1.5 },
      children: [
        { id: "left-heading", type: "heading", props: { level: 3 }, content: text("Left") },
        {
          id: "left-list",
          type: "bulletListItem",
          content: text("item"),
          children: [{ id: "left-nested", type: "paragraph", content: text("nested") }],
        },
      ],
    },
    {
      id: "column-right",
      type: "column",
      props: { width: 0.5 },
      children: [{ id: "right-para", type: "paragraph", content: richInline }],
    },
  ],
};

const tabs = (withProps: boolean) => ({
  id: `tabs-${withProps ? "styled" : "plain"}`,
  type: "tabs",
  props: withProps ? { tabStyle: "pills", align: "center", fullWidth: true } : {},
  children: [
    {
      id: `tab-one-${withProps}`,
      type: "tab",
      props: withProps ? { title: "Overview", icon: "lucide:Rocket:blue" } : {},
      children: [
        {
          id: `tab-one-heading-${withProps}`,
          type: "heading",
          props: { level: 2 },
          content: text("Intro"),
        },
        {
          id: `tab-one-list-${withProps}`,
          type: "bulletListItem",
          content: richInline,
          children: [
            { id: `tab-one-nested-${withProps}`, type: "paragraph", content: text("deep") },
          ],
        },
      ],
    },
    {
      id: `tab-two-${withProps}`,
      type: "tab",
      props: withProps ? { title: "Details 📦", icon: "📦" } : { title: "Tab 2" },
      children: [
        { id: `tab-two-table-${withProps}`, type: "table", content: tableContent },
        {
          id: `tab-two-inner-${withProps}`,
          type: "tabs",
          children: [
            {
              id: `tab-inner-${withProps}`,
              type: "tab",
              props: { title: "Nested" },
              children: [
                { id: `tab-inner-para-${withProps}`, type: "paragraph", content: text("x") },
              ],
            },
          ],
        },
        {
          ...columns,
          id: `tab-two-columns-${withProps}`,
          children: columns.children.map((c) => ({
            ...c,
            id: `${c.id}-${withProps}`,
            children: c.children.map((k) => ({ ...k, id: `${k.id}-${withProps}` })),
          })),
        },
      ],
    },
  ],
});

const cases: [string, any[]][] = [
  ...contentTypes.flatMap(([type]) => [
    [`${type} with defaults`, [representative(type, false)]] as [string, any[]],
    [`${type} with every prop set`, [representative(type, true)]] as [string, any[]],
  ]),
  ["a table with a spanned header cell", [{ id: "spanned", type: "table", content: spannedTable }]],
  ["columns with nested children", [columns]],
  ["tabs with defaults and nested content", [tabs(false)]],
  ["tabs with every prop set and nested content", [tabs(true)]],
];

describe("round trips for every block type in the editor schema", () => {
  it("covers every block type the schema defines", () => {
    const covered = new Set(cases.flatMap(([, blocks]) => blocks.map((b) => b.type)));
    covered.add("column");
    covered.add("tab");
    expect([...covered].sort()).toEqual(Object.keys(blockSchema).sort());
  });

  describe.each(cases)("%s", (_, input) => {
    const pmDoc = toPmDoc(input);
    const expected = docToBlocks(pmDoc, pmSchema);

    it("reads the Y.Doc the live editor writes without loss", () => {
      expect(yDocToBlocks(prosemirrorToYDoc(pmDoc, "document"))).toEqual(expected);
    });

    it("writes the same Y.Doc shape y-prosemirror itself would write", () => {
      expect(shape(blocksToYDoc(expected).getXmlFragment("document"))).toEqual(
        shape(prosemirrorToYDoc(pmDoc, "document").getXmlFragment("document")),
      );
    });

    it("is lossless through blocks -> Y.Doc -> blocks", () => {
      expect(yDocToBlocks(blocksToYDoc(expected))).toEqual(expected);
    });

    it("shows the editor exactly those blocks, without the editor deleting anything", () => {
      const doc = blocksToYDoc(expected);
      let writes = 0;
      doc.on("update", () => writes++);
      const view = editorView(doc);
      expect(() => view.check()).not.toThrow();
      expect(docToBlocks(view, pmSchema)).toEqual(expected);
      expect(writes).toBe(0);
    });

    it("produces snapshot JSON that BlockNoteEditor.create accepts unchanged", () => {
      const snapshot = json(yDocToBlocks(blocksToYDoc(expected)));
      expect(json(createdFrom(snapshot))).toEqual(json(expected));
    });
  });
});

describe("snapshots of documents the editor wrote", () => {
  const commented = () => {
    const comment = (threadId: string) =>
      pmSchema.marks.comment.create({ threadId, orphan: false });
    const bold = pmSchema.marks.bold.create();
    const colour = pmSchema.marks.textColor.create({ stringValue: "red" });
    const node = pmSchema.nodes.doc.create(
      null,
      pmSchema.nodes.blockGroup.create(null, [
        pmSchema.nodes.blockContainer.create(
          { id: "commented" },
          pmSchema.nodes.paragraph.create(null, [
            pmSchema.text("he", [bold, comment("t1")]),
            pmSchema.text("llo", [bold]),
            pmSchema.text(" world", [colour, comment("t1"), comment("t2")]),
          ]),
        ),
      ]),
    );
    return prosemirrorToYDoc(node, "document");
  };

  it("drops comment marks and merges runs whose styles are the same", () => {
    const [paragraph] = yDocToBlocks(commented());
    expect(paragraph!.content).toEqual([
      { type: "text", text: "hello", styles: { bold: true } },
      { type: "text", text: " world", styles: { textColor: "red" } },
    ]);
  });

  it("maps y-prosemirror mark attributes to BlockNote styles", () => {
    const styles = yDocToBlocks(commented())[0]!.content.flatMap((node: any) =>
      Object.values(node.styles),
    );
    for (const value of styles) expect(typeof value === "string" || value === true).toBe(true);
  });

  it("renders a page with an inline comment for viewers", () => {
    expect(() => createdFrom(yDocToBlocks(commented()))).not.toThrow();
  });

  it("keeps the thread ids in the live document", () => {
    const text = (
      ((commented().getXmlFragment("document").get(0) as Y.XmlElement).get(0) as Y.XmlElement).get(
        0,
      ) as Y.XmlElement
    ).get(0) as Y.XmlText;
    expect(JSON.stringify(text.toDelta())).toContain("t2");
  });
});

describe("documents written by the old server path", () => {
  const legacy = () => {
    const doc = new Y.Doc();
    doc.transact(() => {
      const group = new Y.XmlElement("blockGroup");
      const heading = new Y.XmlElement("blockContainer");
      heading.setAttribute("id", "legacy-heading");
      heading.setAttribute("textColor", "red");
      heading.setAttribute("backgroundColor", "yellow");
      const headingContent = new Y.XmlElement("heading");
      headingContent.setAttribute("level", "2");
      const headingText = new Y.XmlText();
      headingText.applyDelta([
        { insert: "Bold", attributes: { bold: true } },
        { insert: " red", attributes: { textColor: "red" } },
        { insert: " stray", attributes: { highlight: "yes" } },
        { insert: " off", attributes: { italic: false } },
      ]);
      headingContent.insert(0, [headingText]);
      heading.insert(0, [headingContent]);
      const todo = new Y.XmlElement("blockContainer");
      todo.setAttribute("id", "legacy-todo");
      const todoContent = new Y.XmlElement("checkListItem");
      todoContent.setAttribute("checked", "false");
      const todoText = new Y.XmlText();
      todoText.insert(0, "unchecked");
      todoContent.insert(0, [todoText]);
      todo.insert(0, [todoContent]);
      const equation = new Y.XmlElement("blockContainer");
      equation.setAttribute("id", "legacy-equation");
      const equationContent = new Y.XmlElement("equation");
      equationContent.setAttribute("latex", "2");
      equation.insert(0, [equationContent]);
      group.insert(0, [heading, todo, equation]);
      doc.getXmlFragment("document").insert(0, [group]);
    });
    return doc;
  };

  it("coerces props by the schema type instead of guessing from the string", () => {
    const [heading, todo, equation] = yDocToBlocks(legacy());
    expect(heading!.props.level).toBe(2);
    expect(todo!.props.checked).toBe(false);
    expect(equation!.props.latex).toBe("2");
  });

  it("recovers block colours stored on the container", () => {
    const [heading] = yDocToBlocks(legacy());
    expect(heading!.props.textColor).toBe("red");
    expect(heading!.props.backgroundColor).toBe("yellow");
  });

  it("repairs the live document into the shape the editor expects", () => {
    const doc = legacy();
    expect(repairYDoc(doc)).toBe(true);
    const expected = docToBlocks(editorView(doc), pmSchema);
    expect(expected[0]!.props).toMatchObject({
      level: 2,
      textColor: "red",
      backgroundColor: "yellow",
    });
    expect(expected[1]!.props.checked).toBe(false);
    expect(expected[0]!.content).toEqual([
      { type: "text", text: "Bold", styles: { bold: true } },
      { type: "text", text: " red", styles: { textColor: "red" } },
      { type: "text", text: " stray off", styles: {} },
    ]);
    expect(yDocToBlocks(doc)).toEqual(expected);
    const container = (doc.getXmlFragment("document").get(0) as Y.XmlElement).get(
      0,
    ) as Y.XmlElement;
    expect(container.getAttribute("textColor")).toBeUndefined();
  });

  it("leaves a healthy document untouched", () => {
    const doc = prosemirrorToYDoc(toPmDoc([representative("heading", true), columns]), "document");
    let writes = 0;
    doc.on("update", () => writes++);
    expect(repairYDoc(doc)).toBe(false);
    expect(writes).toBe(0);
  });

  it("folds extra root groups into one without a leading blank block", () => {
    const doc = blocksToYDoc([block({ id: "kept", type: "heading", content: text("Title") })]);
    doc.transact(() => {
      const stray = new Y.XmlElement("blockGroup");
      const container = new Y.XmlElement("blockContainer");
      container.setAttribute("id", "filler");
      container.insert(0, [new Y.XmlElement("paragraph")]);
      const typed = new Y.XmlElement("blockContainer");
      typed.setAttribute("id", "typed");
      const paragraph = new Y.XmlElement("paragraph");
      const words = new Y.XmlText();
      words.insert(0, "typed on the blank page");
      paragraph.insert(0, [words]);
      typed.insert(0, [paragraph]);
      stray.insert(0, [container, typed]);
      doc.getXmlFragment("document").insert(0, [stray]);
    });
    expect(repairYDoc(doc)).toBe(true);
    expect(doc.getXmlFragment("document").length).toBe(1);
    expect(yDocToBlocks(doc).map((b) => b.id)).toEqual(["typed", "kept"]);
  });
});

describe("blocksToYDoc", () => {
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

  it("wraps top-level blocks in a single blockGroup, as BlockNote's doc node requires", () => {
    const fragment = blocksToYDoc(sample).getXmlFragment("document");
    expect(fragment.length).toBe(1);
    expect((fragment.get(0) as Y.XmlElement).nodeName).toBe("blockGroup");
  });

  it("produces a document BlockNote's ProseMirror schema accepts", () => {
    expect(() => editorView(blocksToYDoc(sample)).check()).not.toThrow();
  });

  it("seeds an empty document with one paragraph so blockGroup is never empty", () => {
    const doc = blocksToYDoc([]);
    const group = doc.getXmlFragment("document").get(0) as Y.XmlElement;
    expect(group.length).toBe(1);
    expect((group.get(0) as Y.XmlElement).nodeName).toBe("blockContainer");
    expect(() => editorView(doc).check()).not.toThrow();
  });

  it("stores props with the types the prop schema declares", () => {
    const doc = blocksToYDoc([
      block({ type: "checkListItem", props: { checked: "false" }, content: text("todo") }),
      block({ type: "heading", props: { level: "2" }, content: text("h") }),
      block({ type: "image", props: { showPreview: "false", previewWidth: "240" } }),
    ]);
    const group = doc.getXmlFragment("document").get(0) as Y.XmlElement;
    const content = (i: number) => (group.get(i) as Y.XmlElement).get(0) as Y.XmlElement;
    expect(content(0).getAttribute("checked")).toBe(false);
    expect(content(1).getAttribute("level")).toBe(2);
    expect(content(2).getAttribute("showPreview")).toBe(false);
    expect(content(2).getAttribute("previewWidth")).toBe(240);
  });

  it("puts block colours on the content node where the editor reads them", () => {
    const doc = blocksToYDoc([
      block({ type: "paragraph", props: { textColor: "red", backgroundColor: "blue" } }),
    ]);
    const container = (doc.getXmlFragment("document").get(0) as Y.XmlElement).get(
      0,
    ) as Y.XmlElement;
    expect(container.getAttributes()).toEqual({ id: expect.any(String) });
    const view = docToBlocks(editorView(doc), pmSchema);
    expect(view[0]!.props).toMatchObject({ textColor: "red", backgroundColor: "blue" });
  });

  it("writes styles in the attribute format y-prosemirror reads, so the editor keeps the text", () => {
    const doc = blocksToYDoc([
      block({ type: "paragraph", content: text("red", { textColor: "red", bold: true }) }),
    ]);
    let writes = 0;
    doc.on("update", () => writes++);
    const view = docToBlocks(editorView(doc), pmSchema);
    expect(writes).toBe(0);
    expect(view[0]!.content).toEqual(text("red", { bold: true, textColor: "red" }));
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
  });

  it("keeps header rows, header columns, widths and cell props", () => {
    const [table] = yDocToBlocks(blocksToYDoc([block({ type: "table", content: tableContent })]));
    expect(table!.content.headerRows).toBe(1);
    expect(table!.content.headerCols).toBe(1);
    expect(table!.content.columnWidths).toEqual([120, undefined, 80]);
    expect(table!.content.rows[0].cells[0].props).toMatchObject({
      backgroundColor: "blue",
      textColor: "red",
      textAlignment: "center",
    });
  });

  it("leaves content-less blocks empty rather than inserting a text node", () => {
    const doc = blocksToYDoc([block({ type: "divider" })]);
    const container = (doc.getXmlFragment("document").get(0) as Y.XmlElement).get(
      0,
    ) as Y.XmlElement;
    expect((container.get(0) as Y.XmlElement).length).toBe(0);
  });

  it("unwraps a columnList with fewer than two columns, as the editor itself does", () => {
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
    const blocks = yDocToBlocks(doc);
    expect(blocks.map((b) => b.type)).toEqual(["paragraph"]);
    expect(blocks[0]!.content).toEqual(text("only"));
    expect(() => editorView(doc).check()).not.toThrow();
  });

  it("emits columnList as a blockGroup child rather than wrapping it in a blockContainer", () => {
    const group = blocksToYDoc([sample[6]!]).getXmlFragment("document").get(0) as Y.XmlElement;
    expect((group.get(0) as Y.XmlElement).nodeName).toBe("columnList");
  });

  it("drops unknown styles and block types instead of writing nodes the editor would delete", () => {
    const doc = blocksToYDoc([
      block({ type: "kanban", children: [block({ type: "paragraph", content: text("kept") })] }),
      block({ type: "paragraph", content: text("hi", { highlight: true, bold: true }) }),
    ]);
    let writes = 0;
    doc.on("update", () => writes++);
    const view = docToBlocks(editorView(doc), pmSchema);
    expect(writes).toBe(0);
    expect(view.map((b: any) => b.content)).toEqual([text("kept"), text("hi", { bold: true })]);
  });
});

describe("inline content nodes", () => {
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
    const kinds = content
      .toArray()
      .map((child) => (child instanceof Y.XmlText ? "text" : (child as Y.XmlElement).nodeName));
    expect(kinds).toEqual(["text", "mention", "text", "mention"]);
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
    expect(blocks[0]!.content.rows[0]!.cells[0].content).toEqual(cell);
  });

  it("writes line breaks as hard breaks outside code blocks", () => {
    const doc = blocksToYDoc([
      block({ type: "paragraph", content: text("one\ntwo") }),
      block({ type: "codeBlock", content: text("one\ntwo") }),
    ]);
    const group = doc.getXmlFragment("document").get(0) as Y.XmlElement;
    const children = (i: number) =>
      ((group.get(i) as Y.XmlElement).get(0) as Y.XmlElement)
        .toArray()
        .map((child) => (child instanceof Y.XmlText ? "text" : (child as Y.XmlElement).nodeName));
    expect(children(0)).toEqual(["text", "hardBreak", "text"]);
    expect(children(1)).toEqual(["text"]);
    expect(yDocToBlocks(doc).map((b) => b.content)).toEqual([text("one\ntwo"), text("one\ntwo")]);
  });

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
  const sample: BlockJson[] = [
    block({ type: "heading", props: { level: 1 }, content: text("Title") }),
    block({ type: "paragraph", content: text("Hello world") }),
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
  ];

  it("round-trips the seeded document", () => {
    const blocks = yDocToBlocks(blocksToYDoc(sample));
    expect(blocks.map((b) => b.type)).toEqual([
      "heading",
      "paragraph",
      "divider",
      "bulletListItem",
      "table",
    ]);
    expect(blocks[0]!.content).toEqual(text("Title"));
    expect(blocks[2]!.content).toBeUndefined();
    expect(blocks[3]!.children[0]!.content).toEqual(text("Nested"));
    expect(blocks[4]!.content.rows[1]!.cells[1].content).toEqual(text("d"));
  });

  it("is stable across a second hydration of its own output", () => {
    const once = yDocToBlocks(blocksToYDoc(sample));
    const twice = yDocToBlocks(blocksToYDoc(once));
    expect(twice).toEqual(once);
  });
});

describe("derived data", () => {
  const pageA = "01J00000000000000000000AAA";
  const pageB = "01J00000000000000000000BBB";
  const fileId = "01J9ABCDEFGHJKMNPQRSTVWXYZ";
  const blocks = yDocToBlocks(
    blocksToYDoc([
      block({
        id: "p1",
        type: "paragraph",
        content: [
          mention({ kind: "page", id: pageA, label: "A" }),
          mention({ kind: "page", id: pageB, label: "B" }),
          mention({ kind: "page", id: pageA, label: "A again" }),
        ],
      }),
      block({
        id: "t1",
        type: "table",
        content: {
          type: "tableContent",
          rows: [{ cells: [[mention({ kind: "page", id: pageB, label: "B" })]] }],
        },
      }),
      block({ id: "img", type: "image", props: { url: `/api/files/${fileId}?v=thumb` } }),
      block({ id: "link", type: "linkToPage", props: { pageId: pageA }, content: [] }),
    ]),
  );

  it("indexes every page a block mentions, including mentions inside tables", () => {
    const entries = extractBlockIndex(blocks);
    const mentions = entries.filter((e) => e.blockType === "mention");
    expect(mentions.map((e) => e.refPageId).sort()).toEqual([pageA, pageB, pageB]);
    expect(new Set(entries.map((e) => e.blockId)).size).toBe(entries.length);
    expect(entries.find((e) => e.blockId === "link")?.refPageId).toBe(pageA);
  });

  it("indexes the files a block points at", () => {
    expect(extractBlockIndex(blocks).find((e) => e.blockId === "img")?.refFileId).toBe(fileId);
  });

  it("collects no reminders from a ticked to-do as the editor stores it", () => {
    const reminder = mention({
      kind: "date",
      date: "2026-10-01",
      reminder: "2026-10-01T09:00:00.000Z",
      remindUser: "u1",
    });
    const doc = prosemirrorToYDoc(
      toPmDoc([
        { id: "done", type: "checkListItem", props: { checked: true }, content: [reminder] },
        { id: "open", type: "checkListItem", props: { checked: false }, content: [reminder] },
        { id: "note", type: "paragraph", content: [reminder] },
      ]),
      "document",
    );
    const reminders: any[] = [];
    extractBlockIndex(yDocToBlocks(doc), reminders);
    expect(reminders.map((r) => r.blockId)).toEqual(["open", "note"]);
  });

  it("derives plain text from the canonical table shape", () => {
    const plain = blocksToPlainText(
      yDocToBlocks(blocksToYDoc([block({ type: "table", content: tableContent })])),
    );
    expect(plain).toContain("Header");
    expect(plain).toContain("row header");
    expect(plain).toContain("In table");
  });
});

describe("fileIdsInUpdate", () => {
  const IMAGE = "01JAAAAAAAAAAAAAAAAAAAAAAA";
  const LINKED = "01JBBBBBBBBBBBBBBBBBBBBBBB";
  const ATTACHED = "01JCCCCCCCCCCCCCCCCCCCCCCC";

  const capture = (doc: Y.Doc, change: () => void) => {
    const updates: Uint8Array[] = [];
    const listener = (update: Uint8Array) => updates.push(update);
    doc.on("update", listener);
    change();
    doc.off("update", listener);
    return updates.flatMap((update) => fileIdsInUpdate(update)).sort();
  };

  it("finds files placed through attributes, marks and pasted text", () => {
    const doc = blocksToYDoc([]);
    const group = doc.getXmlFragment("document").get(0) as Y.XmlElement;
    const found = capture(doc, () =>
      doc.transact(() => {
        const container = new Y.XmlElement("blockContainer");
        container.setAttribute("id", "img");
        const image = new Y.XmlElement("image");
        image.setAttribute("url", `https://easel.test/api/files/${IMAGE}?v=thumb`);
        const file = new Y.XmlElement("file");
        file.setAttribute("fileId", ATTACHED);
        container.insert(0, [image, file]);
        const paragraph = new Y.XmlElement("paragraph");
        const text = new Y.XmlText();
        text.insert(0, "see this", { link: { href: `/api/files/${LINKED}` } });
        text.insert(0, `pasted /api/files/${IMAGE} `);
        paragraph.insert(0, [text]);
        group.insert(group.length, [container, paragraph]);
      }),
    );
    expect(found).toEqual([IMAGE, LINKED, ATTACHED].sort());
  });

  it("finds nothing in an edit that does not mention a file", () => {
    const doc = blocksToYDoc([
      block({ type: "image", props: { url: `/api/files/${IMAGE}`, caption: "" } }),
    ]);
    const image = (
      (doc.getXmlFragment("document").get(0) as Y.XmlElement).get(0) as Y.XmlElement
    ).get(0) as Y.XmlElement;
    expect(capture(doc, () => image.setAttribute("caption", "A caption"))).toEqual([]);
  });
});
