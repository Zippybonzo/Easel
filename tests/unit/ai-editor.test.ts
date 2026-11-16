import {
  caretCommands,
  filterCommands,
  namesCommand,
  recentCommands,
  resultCommands,
  selectionCommands,
} from "@/editor/ai/commands";
import { LiveWriter, markBlocks, pendingSessions, removePending } from "@/editor/ai/live";
import { isSingleParagraph, markdownToBlocks, parseInline } from "@/editor/ai/markdown-blocks";
import { easelSchemaWithColumns } from "@/editor/schema";
import { GROUPS, buildSlashItems, filterSlashItems } from "@/editor/slash-menu";
import { EASEL_BLOCK_SCHEMA, normaliseBlocks } from "@/lib/block-schema";
import {
  blocksToPlainText,
  blocksToYDoc,
  extractBlockIndex,
  yDocToBlocks,
} from "@/server/durable-objects/yjs-blocks";
import { applyAgentNames } from "@/server/export/agents";
import { blocksToHtml } from "@/server/export/html";
import { blocksToMarkdown } from "@/server/export/markdown";
import { BlockNoteEditor } from "@blocknote/core";
import * as React from "react";
import { describe, expect, it } from "vitest";

(globalThis as { React?: unknown }).React = React;

describe("markdown → Easel blocks", () => {
  it("makes headings, lists, to-dos, quotes, code, tables, dividers and equations", () => {
    const blocks = markdownToBlocks(
      [
        "# Title",
        "#### Deep",
        "Some **bold** and *italic* and ~~gone~~ and `code` and [a link](https://example.com).",
        "- one",
        "  - nested",
        "- two",
        "1. first",
        "2. second",
        "- [ ] todo",
        "- [x] done",
        "> quoted",
        "```ts",
        "const a = 1;",
        "```",
        "| A | B |",
        "|---|---|",
        "| 1 | 2 |",
        "---",
        "$$",
        "E = mc^2",
        "$$",
      ].join("\n"),
    );
    expect(blocks.map((b) => b.type)).toEqual([
      "heading",
      "heading",
      "paragraph",
      "bulletListItem",
      "bulletListItem",
      "numberedListItem",
      "numberedListItem",
      "checkListItem",
      "checkListItem",
      "quote",
      "codeBlock",
      "table",
      "divider",
      "equation",
    ]);
    expect(blocks[0]!.props).toEqual({ level: 1 });
    expect(blocks[1]!.props).toEqual({ level: 4 });
    expect(blocks[3]!.children?.[0]?.type).toBe("bulletListItem");
    expect(blocks[7]!.props).toEqual({ checked: false });
    expect(blocks[8]!.props).toEqual({ checked: true });
    expect(blocks[10]!.props).toEqual({ language: "typescript" });
    expect((blocks[11]!.content as any).rows).toHaveLength(2);
    expect(blocks[13]!.props).toEqual({ latex: "E = mc^2" });
    const runs = blocks[2]!.content as any[];
    expect(runs.find((r) => r.text === "bold")?.styles).toEqual({ bold: true });
    expect(runs.find((r) => r.text === "italic")?.styles).toEqual({ italic: true });
    expect(runs.find((r) => r.text === "gone")?.styles).toEqual({ strike: true });
    expect(runs.find((r) => r.text === "code")?.styles).toEqual({ code: true });
    expect(runs.find((r) => r.type === "link")).toMatchObject({ href: "https://example.com/" });
  });

  it("turns emoji quotes and GitHub alerts into callouts", () => {
    expect(markdownToBlocks("> 💡 Remember this")[0]).toMatchObject({
      type: "callout",
      props: { icon: "💡" },
    });
    expect(markdownToBlocks("> [!WARNING]\n> Careful")[0]).toMatchObject({
      type: "callout",
      props: { icon: "⚠️", color: "yellow" },
    });
  });

  it("drops unsafe links and keeps a model's image as a link", () => {
    expect(parseInline("[x](javascript:void)")).toEqual([{ type: "text", text: "x", styles: {} }]);
    const [image] = markdownToBlocks("![A chart](https://example.com/a.png)");
    expect(image!.type).toBe("paragraph");
    expect((image!.content as any[])[0].type).toBe("link");
  });

  it("keeps a table row that is wider than its header", () => {
    const [table] = markdownToBlocks("| A |\n|---|\n| 1 | 2 |");
    const rows = (table!.content as any).rows;
    expect(rows[0].cells).toHaveLength(2);
    expect(rows[1].cells).toHaveLength(2);
  });

  it("builds a checklist and a table from a reformat answer", () => {
    const list = markdownToBlocks("- [ ] Call Sam\n- [x] Send notes");
    expect(list.map((b) => b.type)).toEqual(["checkListItem", "checkListItem"]);
    expect(list.map((b) => b.props)).toEqual([{ checked: false }, { checked: true }]);
    const [table] = markdownToBlocks("| Item | Detail |\n| --- | --- |\n| Apples | 3 \\| 4 |");
    expect((table!.content as any).headerRows).toBe(1);
    expect((table!.content as any).rows[1].cells[1][0].text).toBe("3 | 4");
  });

  it("knows a one-paragraph answer", () => {
    expect(isSingleParagraph(markdownToBlocks("Just text."))).toBe(true);
    expect(isSingleParagraph(markdownToBlocks("- a list"))).toBe(false);
  });

  it("is accepted by the editor as is", () => {
    const editor = BlockNoteEditor.create({ schema: easelSchemaWithColumns as any } as any) as any;
    const md = "## Plan\n\n- [ ] Ship\n\n> 💡 Tip\n\n| A |\n|---|\n| 1 |\n\n```js\nx\n```";
    editor.replaceBlocks(editor.document, markdownToBlocks(md));
    expect(editor.document.map((b: any) => b.type)).toEqual([
      "heading",
      "checkListItem",
      "callout",
      "table",
      "codeBlock",
    ]);
  });
});

describe("live AI writing", () => {
  const create = () =>
    BlockNoteEditor.create({
      schema: easelSchemaWithColumns as any,
      initialContent: [
        { id: "a", type: "paragraph", content: "Before" },
        { id: "b", type: "paragraph", content: "" },
        { id: "c", type: "paragraph", content: "After" },
      ],
    } as any) as any;
  const doc = (editor: any) => editor._tiptapEditor.state.doc;

  it("writes into an empty line as the answer grows, marked as pending", () => {
    const editor = create();
    const writer = new LiveWriter({
      editor,
      awareness: null,
      target: { kind: "caret", blockId: "b", empty: true },
    });
    expect(writer.write("## Pla")).toBe(true);
    expect(editor.getBlock("b").type).toBe("heading");
    writer.write("## Plan\n\n- one\n- tw");
    writer.write("## Plan\n\n- one\n- two");
    expect(editor.document.map((b: any) => b.type)).toEqual([
      "paragraph",
      "heading",
      "bulletListItem",
      "bulletListItem",
      "paragraph",
    ]);
    const pending = pendingSessions(doc(editor)).get(writer.key);
    expect(pending?.blockIds).toHaveLength(3);
    writer.keep("insert");
    expect(pendingSessions(doc(editor)).size).toBe(0);
    expect(editor.document[2].content[0].styles).toEqual({});
  });

  it("removes exactly what it wrote, and gives the empty line back", () => {
    const editor = create();
    const writer = new LiveWriter({
      editor,
      awareness: null,
      target: { kind: "caret", blockId: "b", empty: true },
    });
    writer.write("One\n\nTwo");
    writer.discard();
    expect(editor.document.map((b: any) => b.id)).toEqual(["a", "b", "c"]);
    expect(editor.getBlock("b")).toMatchObject({ type: "paragraph", content: [] });
  });

  it("replacing a whole paragraph with a list leaves no empty paragraph behind", () => {
    const editor = create();
    const writer = new LiveWriter({
      editor,
      awareness: null,
      target: { kind: "selection", from: 3, to: 9, blockIds: ["a"], whole: false, text: "Before" },
    });
    writer.write("- one\n- two");
    writer.keep("replace");
    expect(editor.document.map((b: any) => b.type)).toEqual([
      "bulletListItem",
      "bulletListItem",
      "paragraph",
      "paragraph",
    ]);
    expect(editor.getBlock("a")).toBeUndefined();
  });

  it("writes a rewrite under the selection and replaces the original on Replace", () => {
    const editor = create();
    const writer = new LiveWriter({
      editor,
      awareness: null,
      target: { kind: "selection", from: 0, to: 0, blockIds: ["a"], whole: true, text: "Before" },
    });
    writer.write("Better before");
    expect(editor.document.map((b: any) => b.content?.[0]?.text ?? "")).toEqual([
      "Before",
      "Better before",
      "",
      "After",
    ]);
    writer.keep("replace");
    expect(editor.document.map((b: any) => b.content?.[0]?.text ?? "")).toEqual([
      "Better before",
      "",
      "After",
    ]);
  });

  it("lets anyone remove pending text whose writer is gone", () => {
    const editor = create();
    const writer = new LiveWriter({
      editor,
      awareness: null,
      target: { kind: "selection", from: 0, to: 0, blockIds: ["c"], whole: true, text: "After" },
    });
    writer.write("Half an answ");
    writer.finish();
    expect(pendingSessions(doc(editor)).has(writer.key)).toBe(true);
    removePending(editor, writer.key);
    expect(editor.document.map((b: any) => b.id)).toEqual(["a", "b", "c"]);
  });

  it("marks every run of text, links and table cells included", () => {
    const [table, para] = markBlocks(
      markdownToBlocks("| A |\n|---|\n| [x](https://e.com) |\n\nHi"),
      "ai_k",
    );
    expect((table!.content as any).rows[1].cells[0][0].content[0].styles.aiPending).toBe("ai_k");
    expect((para!.content as any)[0].styles.aiPending).toBe("ai_k");
  });
});

describe("AI and agent blocks on the server", () => {
  const blocks = normaliseBlocks(
    [
      {
        id: "ai1",
        type: "aiBlock",
        props: {
          prompt: "Key decisions",
          generatedAt: "2026-11-01T10:00:00.000Z",
          generatedBy: "u1",
          generatedByName: "Ada",
        },
        children: [
          {
            id: "c1",
            type: "bulletListItem",
            content: [{ type: "text", text: "Ship in May", styles: { aiPending: "ai_x" } }],
          },
        ],
      },
      { id: "ag1", type: "agentEmbed", props: { agentId: "agent-1" } },
    ],
    EASEL_BLOCK_SCHEMA,
  );

  it("survives blocks → Y.Doc → blocks", () => {
    const round = yDocToBlocks(blocksToYDoc(blocks));
    expect(round).toEqual(blocks);
    expect(round[0]!.props.prompt).toBe("Key decisions");
    expect(round[1]!.props.agentId).toBe("agent-1");
  });

  it("feeds generated content, not the prompt, into search text", () => {
    const text = blocksToPlainText(blocks);
    expect(text).toContain("Ship in May");
    expect(text).not.toContain("Key decisions");
  });

  it("is in the block index", () => {
    const types = extractBlockIndex(blocks).map((e) => e.blockType);
    expect(types).toEqual(expect.arrayContaining(["aiBlock", "agentEmbed"]));
  });

  it("exports the content plainly and the agent as a line, with no pending marking", () => {
    const named = applyAgentNames(blocks as any, new Map([["agent-1", "Weekly digest"]]));
    const md = blocksToMarkdown(named);
    expect(md).toContain("- Ship in May");
    expect(md).not.toContain("  - Ship in May");
    expect(md).toContain("Agent: Weekly digest");
    expect(md).not.toMatch(/aiPending|ai_x/);
    const html = blocksToHtml(named);
    expect(html).toContain('<div class="ai-block"><ul><li>Ship in May</li></ul></div>');
    expect(html).toContain("Agent: Weekly digest");
    expect(html).not.toMatch(/aiPending|ai_x/);
  });
});

describe("slash menu AI group", () => {
  const all = { writing: true, blocks: true, images: true, customAgents: true };

  it("is absent without AI", () => {
    const items = buildSlashItems({} as any, { pageId: "P", teamspaceId: null });
    expect(items.some((i) => i.group === GROUPS.ai)).toBe(false);
  });

  it("offers the AI entries after basic blocks, each behind its feature", () => {
    const items = buildSlashItems({} as any, { pageId: "P", teamspaceId: null, ai: all });
    const order = [...new Set(filterSlashItems(items, "").map((item) => item.group))];
    expect(order.slice(0, 3)).toEqual([GROUPS.suggested, GROUPS.basic, GROUPS.ai]);
    expect(items.filter((i) => i.group === GROUPS.ai).map((i) => i.title)).toEqual([
      "Ask AI",
      "Continue writing",
      "Summarise page",
      "Action items",
      "AI block",
      "AI image",
      "Embedded agent",
    ]);
    const some = buildSlashItems({} as any, {
      pageId: "P",
      teamspaceId: null,
      ai: { ...all, writing: false, customAgents: false },
    });
    expect(some.filter((i) => i.group === GROUPS.ai).map((i) => i.title)).toEqual([
      "AI block",
      "AI image",
    ]);
    expect(filterSlashItems(items, "ai block")[0]!.title).toBe("AI block");
  });
});

describe("writing menu", () => {
  const context = { canContinue: true, pageHasText: true, agent: true, images: true, blocks: true };

  it("treats a word or two that names a command as that command, and a sentence as a prompt", () => {
    const selection = selectionCommands(context);
    expect(namesCommand(selection, "fix")).toBe(true);
    expect(filterCommands(selection, "fix")[0]!.key).toBe("fix");
    expect(namesCommand(selection, "tone")).toBe(true);
    expect(namesCommand(selection, "translate")).toBe(true);
    expect(namesCommand(selection, "fix the tense in the second sentence")).toBe(false);
    expect(namesCommand(selection, "zebra")).toBe(false);
    // An alias alone is a hint, not a name: "polish" could be a language or a request.
    expect(namesCommand(selection, "polish")).toBe(false);
    expect(namesCommand(caretCommands(context), "outline")).toBe(true);
  });

  it("never lets a recent prompt decide that something typed is a command", () => {
    const recents = recentCommands(["Fix the intro"], true);
    expect(namesCommand(recents, "fix")).toBe(false);
    expect(recents[0]!.run).toEqual({ action: "custom", instruction: "Fix the intro" });
    expect(recentCommands(["A launch email"], false)[0]!.run).toEqual({
      action: "draft",
      instruction: "A launch email",
    });
  });

  it("lists what to do with a result, the way the request implies first", () => {
    const replace = resultCommands({ selection: true, primary: "replace", canRetry: true });
    expect(replace.map((c) => c.key)).toEqual([
      "replace",
      "insert",
      "refine-shorter",
      "refine-longer",
      "refine-simpler",
      "tone",
      "translate",
      "retry",
      "discard",
    ]);
    const explain = resultCommands({ selection: true, primary: "insert", canRetry: true });
    expect(explain.slice(0, 2).map((c) => c.key)).toEqual(["insert", "replace"]);
    const caret = resultCommands({ selection: false, primary: "insert", canRetry: false });
    expect(caret[0]).toMatchObject({ label: "Done", settle: "insert" });
    expect(caret[1]).toMatchObject({ label: "Continue writing", continues: true });
    expect(replace.some((c) => c.continues)).toBe(false);
    expect(caret.some((c) => c.retry)).toBe(false);
    expect(caret.at(-1)).toMatchObject({ settle: "discard", separated: true });
    expect(filterCommands(replace, "short")[0]!.key).toBe("refine-shorter");
  });
});
