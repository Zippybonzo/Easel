import { tabsBlock } from "@/editor/blocks/tabs-block";
import {
  activateTab,
  moveTab,
  tabBackspace,
  tabDeleteBlocked,
  tabEnter,
  tabHasContent,
  tabIndentBlocked,
  tabOutdentBlocked,
  tabsGroup,
  tabsKey,
  tabsPlugin,
} from "@/editor/blocks/tabs-state";
import { canIndentBlock } from "@/editor/nesting";
import { easelSchemaWithColumns } from "@/editor/schema";
import { buildSlashItems } from "@/editor/slash-menu";
import { EASEL_BLOCK_SCHEMA, normaliseBlocks } from "@/lib/block-schema";
import {
  blocksToPlainText,
  blocksToYDoc,
  extractBlockIndex,
  yDocToBlocks,
} from "@/server/durable-objects/yjs-blocks";
import { blocksToHtml } from "@/server/export/html";
import { blocksToMarkdown } from "@/server/export/markdown";
import { BlockNoteEditor, docToBlocks } from "@blocknote/core";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import * as React from "react";
import { describe, expect, it } from "vitest";

(globalThis as { React?: unknown }).React = React;

const text = (value: string) => [{ type: "text", text: value, styles: {} }];
const para = (id: string, value = "") => ({ id, type: "paragraph", content: text(value) });
const tab = (id: string, title: string, children: any[]) => ({
  id,
  type: "tab",
  props: { title },
  children,
});

const sample = () => [
  para("before", "Before"),
  {
    id: "tabs",
    type: "tabs",
    children: [
      tab("t1", "One", [para("a1", "alpha"), para("a2", "beta")]),
      tab("t2", "Two", [para("b1", "gamma")]),
      tab("t3", "Three", [para("c1", "")]),
    ],
  },
  para("after", "After"),
];

const create = (content: unknown[] = sample()) =>
  BlockNoteEditor.create({
    schema: easelSchemaWithColumns as any,
    initialContent: JSON.parse(JSON.stringify(content)),
  } as any) as any;

/**
 * Headless BlockNote editors have no ProseMirror plugins, so the tabs plugin runs here in a
 * plain EditorState with the editor's real schema and document, behind a minimal view.
 */
type FakeView = { state: EditorState; dispatch: (tr: Transaction) => void; focus: () => void };

function mount(content: unknown[] = sample()) {
  const editor = create(content);
  const view: FakeView = {
    state: EditorState.create({
      doc: editor._tiptapEditor.state.doc,
      plugins: [tabsPlugin()],
    }),
    dispatch(tr) {
      view.state = view.state.applyTransaction(tr).state;
    },
    focus() {},
  };
  const blocks = () => docToBlocks(view.state.doc, editor.pmSchema) as any[];
  const find = (id: string) => {
    let found: { pos: number; node: any } | null = null;
    view.state.doc.descendants((node, pos) => {
      if (found) return false;
      if (node.type.name === "blockContainer" && node.attrs.id === id) found = { pos, node };
      return true;
    });
    return found as unknown as { pos: number; node: any };
  };
  const caret = (id: string, side: "start" | "end" = "start") => {
    const { pos, node } = find(id);
    const at = pos + 2 + (side === "end" ? node.firstChild.content.size : 0);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));
    return view as any;
  };
  const caretBlock = () => {
    const { $from } = view.state.selection;
    return String($from.node($from.depth - 1).attrs.id);
  };
  const get = (id: string, list = blocks()): any => {
    for (const block of list) {
      if (block.id === id) return block;
      const inner = get(id, block.children ?? []);
      if (inner) return inner;
    }
    return null;
  };
  return { editor, view: view as any, blocks, find, caret, caretBlock, get };
}

const shape = (blocks: any[]): any[] =>
  blocks.map((b) =>
    b.children?.length ? { [`${b.type}:${b.id}`]: shape(b.children) } : `${b.type}:${b.id}`,
  );

describe("tabs snapshot shape", () => {
  it("moves stray blocks into tabs, fills empty tabs and unwraps tabs outside a tabs block", () => {
    const blocks = normaliseBlocks(
      [
        {
          id: "tabs",
          type: "tabs",
          children: [
            para("lead", "lead"),
            tab("t1", "One", [para("a")]),
            para("stray", "stray"),
            tab("t2", "Two", []),
          ],
        },
        tab("loose", "Loose", [para("kept", "kept")]),
        { id: "empty", type: "tabs", children: [] },
      ],
      EASEL_BLOCK_SCHEMA,
    );
    expect(blocks.map((b) => b.id)).toEqual(["tabs", "kept"]);
    const [t1, t2] = blocks[0]!.children;
    expect(t1!.children.map((b) => b.id)).toEqual(["lead", "a", "stray"]);
    expect(t2!.children).toHaveLength(1);
    expect(t2!.children[0]!.type).toBe("paragraph");
  });

  it("wraps a tabs block's loose children in a first tab", () => {
    const [block] = normaliseBlocks(
      [{ id: "tabs", type: "tabs", children: [para("p", "x")] }],
      EASEL_BLOCK_SCHEMA,
    );
    expect(block!.children).toHaveLength(1);
    expect(block!.children[0]!.type).toBe("tab");
    expect(block!.children[0]!.props.title).toBe("Tab 1");
    expect(block!.children[0]!.children[0]!.id).toBe("p");
  });

  it("starts from the slash menu with two named tabs that survive the server round trip", () => {
    const blocks = normaliseBlocks([tabsBlock()], EASEL_BLOCK_SCHEMA);
    const round = yDocToBlocks(blocksToYDoc(blocks));
    expect(round).toEqual(blocks);
    expect(round[0]!.children.map((t) => t.props.title)).toEqual(["Tab 1", "Tab 2"]);
    const editor = create(round);
    expect(editor.document[0].type).toBe("tabs");
    expect(editor.document[0].children.map((t: any) => t.type)).toEqual(["tab", "tab"]);
  });

  it("indexes hidden tabs for search, backlinks and reminders", () => {
    const blocks = normaliseBlocks(
      [
        {
          id: "tabs",
          type: "tabs",
          children: [
            tab("t1", "Shown", [para("a", "visible")]),
            tab("t2", "Hidden title", [
              {
                id: "m",
                type: "paragraph",
                content: [
                  { type: "mention", props: { kind: "page", id: "01PAGE", label: "Linked" } },
                ],
              },
            ]),
          ],
        },
      ],
      EASEL_BLOCK_SCHEMA,
    );
    expect(blocksToPlainText(blocks)).toContain("Hidden title");
    expect(blocksToPlainText(blocks)).toContain("visible");
    expect(extractBlockIndex(blocks).map((e) => e.refPageId)).toContain("01PAGE");
  });
});

describe("tabs exports", () => {
  const blocks = normaliseBlocks(
    [
      {
        id: "tabs",
        type: "tabs",
        children: [
          {
            ...tab("t1", "Setup", [para("a", "Install it")]),
            props: { title: "Setup", icon: "🚀" },
          },
          {
            ...tab("t2", "Usage", [para("b", "Run it")]),
            props: { title: "Usage", icon: "lucide:Play" },
          },
        ],
      },
    ],
    EASEL_BLOCK_SCHEMA,
  );

  it("writes every tab to markdown as a heading and its content", () => {
    expect(blocksToMarkdown(blocks)).toBe("### 🚀 Setup\n\nInstall it\n\n### Usage\n\nRun it");
  });

  it("writes every tab to html as a titled section", () => {
    expect(blocksToHtml(blocks)).toBe(
      '<div class="tabs"><section class="tab"><h3>🚀 Setup</h3><p>Install it</p></section><section class="tab"><h3>Usage</h3><p>Run it</p></section></div>',
    );
  });
});

describe("tabs in the editor", () => {
  it("is offered in the slash menu", () => {
    const item = buildSlashItems({} as any, { pageId: "P", teamspaceId: null }).find(
      (i) => i.key === "tabs",
    );
    expect(item?.title).toBe("Tabs");
    expect(item?.aliases).toEqual(expect.arrayContaining(["tabs", "tabbed", "tab group"]));
  });

  it("shows the first tab, and switches per viewer without touching the document", () => {
    const { view } = mount();
    expect(tabsGroup(view.state, "tabs")?.active).toBe("t1");
    const before = view.state.doc;
    activateTab(view, "tabs", "t2");
    expect(tabsGroup(view.state, "tabs")?.active).toBe("t2");
    expect(view.state.doc).toBe(before);
    const panels = tabsKey
      .getState(view.state)!
      .decorations.find()
      .map((d: any) => d.type.attrs["data-tab-panel"]);
    expect(panels).toEqual(["hidden", "active", "hidden"]);
  });

  it("follows the caret into a hidden tab", () => {
    const { view, caret } = mount();
    caret("c1");
    expect(tabsGroup(view.state, "tabs")?.active).toBe("t3");
  });

  it("moves the caret along when a switch would hide it", () => {
    const { view, caret, caretBlock } = mount();
    caret("a2");
    activateTab(view, "tabs", "t2");
    expect(caretBlock()).toBe("b1");
    expect(tabsGroup(view.state, "tabs")?.active).toBe("t2");
  });

  it("puts blocks that land between tabs into a tab and refills emptied tabs", () => {
    const { view, find, blocks } = mount();
    const tabs = find("tabs");
    const groupEnd = tabs.pos + tabs.node.nodeSize - 1;
    const { schema } = view.state;
    const stray = schema.nodes.blockContainer.create(
      { id: "stray" },
      schema.nodes.paragraph.create(null, schema.text("stray")),
    );
    view.dispatch(view.state.tr.insert(groupEnd - 1, stray));
    expect(shape(blocks())[1]).toEqual({
      "tabs:tabs": [
        { "tab:t1": ["paragraph:a1", "paragraph:a2"] },
        { "tab:t2": ["paragraph:b1"] },
        { "tab:t3": ["paragraph:c1", "paragraph:stray"] },
      ],
    });
    const b1 = find("b1");
    view.dispatch(view.state.tr.delete(b1.pos, b1.pos + b1.node.nodeSize));
    const t2 = blocks()[1].children[1];
    expect(t2.children).toHaveLength(1);
    expect(t2.children[0].type).toBe("paragraph");
  });

  it("unwraps a tab that ends up outside a tabs block", () => {
    const { view, find, blocks } = mount();
    const after = find("after");
    const { schema } = view.state;
    const loose = schema.nodes.blockContainer.create({ id: "loose" }, [
      schema.nodes.tab.create({ title: "Loose" }),
      schema.nodes.blockGroup.create(null, [
        schema.nodes.blockContainer.create(
          { id: "x" },
          schema.nodes.paragraph.create(null, schema.text("x")),
        ),
      ]),
    ]);
    view.dispatch(view.state.tr.insert(after.pos + after.node.nodeSize, loose));
    expect(blocks().map((b) => b.id)).toEqual(["before", "tabs", "after", "x"]);
  });

  it("leaves remote changes to the client that made them", () => {
    const { view, find, blocks } = mount();
    const tabs = find("tabs");
    const { schema } = view.state;
    const stray = schema.nodes.blockContainer.create(
      { id: "stray" },
      schema.nodes.paragraph.create(null, schema.text("stray")),
    );
    view.dispatch(
      view.state.tr
        .insert(tabs.pos + tabs.node.nodeSize - 2, stray)
        .setMeta("y-sync$", { isChangeOrigin: true }),
    );
    expect(blocks()[1].children.map((b: any) => b.id)).toEqual(["t1", "t2", "t3", "stray"]);
  });

  it("never lifts a block out of a tab with Backspace, Shift+Tab or Outdent", () => {
    const { editor, view, caret, get } = mount();
    caret("a1");
    expect(tabBackspace(view)).toBe(true);
    expect(get("t1").children.map((b: any) => b.id)).toEqual(["a1", "a2"]);
    expect(tabOutdentBlocked(view.state)).toBe(true);
    expect(canIndentBlock(editor, "a1", "out")).toBe(false);
    caret("a2");
    expect(tabBackspace(view)).toBe(true);
    const t1 = get("t1");
    expect(t1.children).toHaveLength(1);
    expect(t1.children[0].content[0].text).toBe("alphabeta");
    expect(get("tabs").children.map((b: any) => b.id)).toEqual(["t1", "t2", "t3"]);
  });

  it("merges a block that has children and keeps the children in the tab", () => {
    const { view, caret, get } = mount([
      {
        id: "tabs",
        type: "tabs",
        children: [
          tab("t1", "One", [
            para("a", "a"),
            { ...para("b", "b"), children: [para("kid", "kid")] },
            para("c", "c"),
          ]),
        ],
      },
    ]);
    caret("b");
    expect(tabBackspace(view)).toBe(true);
    expect(shape(get("t1").children)).toEqual(["paragraph:a", "paragraph:kid", "paragraph:c"]);
    expect(get("a").content[0].text).toBe("ab");
  });

  it("deletes an empty first block of a tab that has more below", () => {
    const { view, caret, get } = mount([
      { id: "tabs", type: "tabs", children: [tab("t1", "One", [para("e"), para("n", "next")])] },
    ]);
    caret("e");
    expect(tabBackspace(view)).toBe(true);
    expect(get("t1").children.map((b: any) => b.id)).toEqual(["n"]);
  });

  it("adds a block below on Enter in an empty block instead of leaving the tab", () => {
    const { view, caret, caretBlock, get } = mount();
    caret("c1");
    expect(tabEnter(view)).toBe(true);
    const kids = get("t3").children;
    expect(kids).toHaveLength(2);
    expect(caretBlock()).toBe(kids[1].id);
  });

  it("keeps Delete at the end of a tab inside the tab", () => {
    const { caret } = mount();
    expect(tabDeleteBlocked(caret("a2", "end").state)).toBe(true);
    expect(tabDeleteBlocked(caret("a1", "end").state)).toBe(false);
    expect(tabDeleteBlocked(caret("before", "end").state)).toBe(false);
  });

  it("does not nest the block below a tabs block into it", () => {
    const { editor, caret } = mount();
    expect(tabIndentBlocked(caret("after").state)).toBe(true);
    expect(canIndentBlock(editor, "after", "in")).toBe(false);
    expect(tabIndentBlocked(caret("a2").state)).toBe(false);
  });

  it("reorders tabs as one change and keeps the caret in the moved tab", () => {
    const { view, caret, caretBlock, get } = mount();
    caret("a1");
    moveTab(view, "tabs", 0, 2);
    expect(get("tabs").children.map((b: any) => b.id)).toEqual(["t2", "t3", "t1"]);
    expect(caretBlock()).toBe("a1");
    expect(tabsGroup(view.state, "tabs")?.active).toBe("t1");
    moveTab(view, "tabs", 2, 0);
    expect(get("tabs").children.map((b: any) => b.id)).toEqual(["t1", "t2", "t3"]);
  });

  it("knows which tabs have content worth confirming before deleting", () => {
    const { view } = mount();
    expect(tabHasContent(view.state, "tabs", "t1")).toBe(true);
    expect(tabHasContent(view.state, "tabs", "t3")).toBe(false);
  });
});
