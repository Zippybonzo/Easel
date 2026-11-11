import {
  blocksToPlainText,
  blocksToYDoc,
  extractBlockIndex,
  yDocToBlocks,
} from "@/server/durable-objects/yjs-blocks";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";

const blocks = [
  {
    id: "b1",
    type: "heading",
    props: { level: 1 },
    content: [{ type: "text", text: "Title", styles: {} }],
    children: [],
  },
  {
    id: "b2",
    type: "paragraph",
    props: {},
    content: [
      { type: "text", text: "Hello ", styles: {} },
      { type: "text", text: "world", styles: { bold: true } },
    ],
    children: [
      {
        id: "b3",
        type: "bulletListItem",
        props: {},
        content: [{ type: "text", text: "nested", styles: {} }],
        children: [],
      },
    ],
  },
  {
    id: "b4",
    type: "childDatabase",
    props: { databaseId: "db1", viewId: "v1" },
    content: [],
    children: [],
  },
];

describe("Yjs ↔ BlockNote conversion", () => {
  it("round-trips blocks through a Yjs document", () => {
    const doc = blocksToYDoc(blocks as any);
    const out = yDocToBlocks(doc);
    expect(out).toHaveLength(3);
    expect(out[0]!.type).toBe("heading");
    expect(out[0]!.props.level).toBe(1);
    expect(out[1]!.children).toHaveLength(1);
    expect(out[1]!.children[0]!.type).toBe("bulletListItem");
  });

  it("keeps text marks", () => {
    const doc = blocksToYDoc(blocks as any);
    const out = yDocToBlocks(doc);
    const content = out[1]!.content as any[];
    expect(content.find((c) => c.text === "world")?.styles.bold).toBe(true);
  });

  it("derives plain text for search", () => {
    expect(blocksToPlainText(blocks as any)).toContain("Hello world");
    expect(blocksToPlainText(blocks as any)).toContain("nested");
  });

  it("extracts references for the block index", () => {
    const entries = extractBlockIndex(blocks as any);
    const dbEntry = entries.find((e) => e.blockType === "childDatabase");
    expect(dbEntry?.refDatabaseId).toBe("db1");
    expect(dbEntry?.refViewId).toBe("v1");
  });

  it("converges when two clients edit concurrently", () => {
    const append = (doc: Y.Doc, id: string, text: string) => {
      doc.transact(() => {
        const fragment = doc.getXmlFragment("document");
        const container = new Y.XmlElement("blockContainer");
        container.setAttribute("id", id);
        const content = new Y.XmlElement("paragraph");
        const node = new Y.XmlText();
        node.insert(0, text);
        content.insert(0, [node]);
        container.insert(0, [content]);
        fragment.insert(fragment.length, [container]);
      });
    };

    const a = blocksToYDoc(blocks as any);
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));

    append(a, "a-new", "from A");
    append(b, "b-new", "from B");

    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));

    const textA = blocksToPlainText(yDocToBlocks(a) as any);
    const textB = blocksToPlainText(yDocToBlocks(b) as any);
    expect(textA).toEqual(textB);
    expect(textA).toContain("from A");
    expect(textA).toContain("from B");
  });

  it("round-trips a tabs block with its hidden tabs", () => {
    const tabs = [
      {
        id: "tabs",
        type: "tabs",
        props: { tabStyle: "pills" },
        children: [
          {
            id: "t1",
            type: "tab",
            props: { title: "One" },
            children: [blocks[1]!],
          },
          {
            id: "t2",
            type: "tab",
            props: { title: "Two", icon: "📦" },
            children: [blocks[2]!],
          },
        ],
      },
    ];
    const out = yDocToBlocks(blocksToYDoc(tabs as any));
    expect(out[0]!.type).toBe("tabs");
    expect(out[0]!.props.tabStyle).toBe("pills");
    expect(out[0]!.children.map((t) => t.props.title)).toEqual(["One", "Two"]);
    expect(out[0]!.children[1]!.children[0]!.type).toBe("childDatabase");
    expect(blocksToPlainText(out)).toContain("Two");
    expect(extractBlockIndex(out).find((e) => e.blockType === "childDatabase")?.refDatabaseId).toBe(
      "db1",
    );
  });
});
