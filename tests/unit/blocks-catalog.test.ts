import { CheckListItem } from "@/editor/blocks/check-list";
import { filterLanguages, isMermaid, languageName } from "@/editor/blocks/code-block";
import { clampEmbedHeight } from "@/editor/blocks/embed-block";
import { clampPdfHeight } from "@/editor/blocks/pdf-block";
import { EMOJI_QUERY, emojiTriggerValid } from "@/editor/emoji-items";
import { easelSchemaWithColumns } from "@/editor/schema";
import {
  GROUPS,
  type SlashItem,
  buildSlashItems,
  columnsBlock,
  filterSlashItems,
} from "@/editor/slash-menu";
import { TURN_INTO } from "@/editor/turn-into";
import { EASEL_BLOCK_SCHEMA, normaliseBlocks } from "@/lib/block-schema";
import { blocksToPlainText, blocksToYDoc, yDocToBlocks } from "@/server/durable-objects/yjs-blocks";
import { blocksToHtml } from "@/server/export/html";
import { blocksToMarkdown } from "@/server/export/markdown";
import { markdownToBlocks } from "@/server/import/markdown-parser";
import { BlockNoteEditor } from "@blocknote/core";
import * as React from "react";
import { describe, expect, it } from "vitest";

(globalThis as { React?: unknown }).React = React;
const items = buildSlashItems({} as any, { pageId: "P", teamspaceId: null });
const titles = (list: SlashItem[]) => list.map((item) => item.title);
const inGroup = (group: string) => items.filter((item) => item.group === group);

describe("slash menu catalogue", () => {
  it("groups items like Notion, in Notion's order", () => {
    const order = [...new Set(filterSlashItems(items, "").map((item) => item.group))];
    expect(order).toEqual([
      GROUPS.suggested,
      GROUPS.basic,
      GROUPS.media,
      GROUPS.database,
      GROUPS.advanced,
      GROUPS.inline,
      GROUPS.embeds,
    ]);
  });

  it("offers every Notion basic block", () => {
    expect(titles(inGroup(GROUPS.basic))).toEqual([
      "Text",
      "Page",
      "To-do list",
      "Heading 1",
      "Heading 2",
      "Heading 3",
      "Heading 4",
      "Table",
      "Bulleted list",
      "Numbered list",
      "Toggle list",
      "Quote",
      "Divider",
      "Link to page",
      "Callout",
      "Toggle heading 1",
      "Toggle heading 2",
      "Toggle heading 3",
      "Toggle heading 4",
    ]);
  });

  it("offers media, advanced, inline and embed blocks", () => {
    expect(titles(inGroup(GROUPS.media))).toEqual([
      "Image",
      "Web bookmark",
      "Video",
      "Audio",
      "Code",
      "File",
      "PDF",
    ]);
    expect(titles(inGroup(GROUPS.advanced))).toEqual(
      expect.arrayContaining([
        "Table of contents",
        "Block equation",
        "Button",
        "Breadcrumb",
        "Synced block",
        "2 columns",
        "3 columns",
        "4 columns",
        "5 columns",
      ]),
    );
    expect(titles(inGroup(GROUPS.inline))).toEqual([
      "Mention a person",
      "Mention a page",
      "Date or reminder",
      "Inline equation",
      "Emoji",
    ]);
    const embeds = titles(inGroup(GROUPS.embeds));
    for (const name of [
      "Embed",
      "Google Drive",
      "Google Docs",
      "Google Sheets",
      "Google Slides",
      "Figma",
      "Miro",
      "Loom",
      "Whimsical",
      "Framer",
      "InVision",
      "Abstract",
      "Typeform",
      "Tally",
      "CodePen",
      "Replit",
      "GitHub Gist",
      "X (Tweet)",
      "Google Maps",
      "Google Calendar",
      "Spotify",
      "SoundCloud",
      "Apple Music",
      "YouTube",
      "Vimeo",
      "Excalidraw",
      "Lucidchart",
      "Airtable",
      "Calendly",
      "Widget",
    ])
      expect(embeds).toContain(name);
    expect(titles(inGroup(GROUPS.database))).toEqual(
      expect.arrayContaining([
        "Database – Inline",
        "Database – Full page",
        "Linked view of database",
      ]),
    );
  });

  it("gives every item an icon, a one-line description and a unique key", () => {
    const keys = new Set<string>();
    for (const item of items.filter((i) => i.group !== GROUPS.suggested)) {
      expect(item.icon, item.title).toBeTruthy();
      expect(item.subtext, item.title).toMatch(/^[A-Z].*\.$/);
      expect(item.subtext!.length, item.title).toBeLessThan(80);
      expect(keys.has(`${item.group}:${item.key}`), item.key).toBe(false);
      keys.add(`${item.group}:${item.key}`);
    }
  });

  it("shows the markdown shortcut where one exists", () => {
    const badge = (title: string) => items.find((item) => item.title === title)?.badge;
    expect(badge("To-do list")).toBe("[]");
    expect(badge("Heading 1")).toBe("#");
    expect(badge("Heading 4")).toBe("####");
    expect(badge("Bulleted list")).toBe("-");
    expect(badge("Numbered list")).toBe("1.");
    expect(badge("Toggle list")).toBe(">");
    expect(badge("Quote")).toBe('"');
    expect(badge("Divider")).toBe("---");
    expect(badge("Code")).toBe("```");
    expect(badge("Block equation")).toBe("$$");
    expect(badge("Emoji")).toBe(":");
  });

  it("filters by title and alias, best match first", () => {
    expect(filterSlashItems(items, "h1")[0]!.title).toBe("Heading 1");
    expect(filterSlashItems(items, "todo")[0]!.title).toBe("To-do list");
    expect(filterSlashItems(items, "mermaid")[0]!.title).toBe("Code");
    expect(filterSlashItems(items, "gist")[0]!.title).toBe("GitHub Gist");
    expect(filterSlashItems(items, "tweet")[0]!.title).toBe("X (Tweet)");
    expect(filterSlashItems(items, "clock")[0]!.title).toBe("Widget");
    expect(titles(filterSlashItems(items, "col")).slice(0, 4)).toEqual([
      "2 columns",
      "3 columns",
      "4 columns",
      "5 columns",
    ]);
    expect(filterSlashItems(items, "pdf")[0]!.title).toBe("PDF");
    expect(filterSlashItems(items, "zzzz")).toEqual([]);
  });

  it("keeps groups together when filtering, and hides turn-into until searched", () => {
    const result = filterSlashItems(items, "heading");
    const groups = result.map((item) => item.group);
    expect(groups.filter((g, i) => g !== groups[i - 1]).length).toBe(new Set(groups).size);
    expect(filterSlashItems(items, "").some((item) => item.group === GROUPS.turnInto)).toBe(false);
    expect(titles(filterSlashItems(items, "turn into heading 4"))).toContain("Turn into heading 4");
  });
});

describe("turn into", () => {
  it("covers headings and toggle headings up to level 4", () => {
    const labels = TURN_INTO.map(([label]) => label);
    expect(labels).toEqual(expect.arrayContaining(["Heading 4", "Toggle heading 4", "Callout"]));
    const toggle4 = TURN_INTO.find(([label]) => label === "Toggle heading 4")!;
    expect(toggle4[2]).toEqual({ level: 4, isToggleable: true });
  });
});

describe("columns", () => {
  it.each([2, 3, 4, 5])("builds %i columns that survive the server round trip", (count) => {
    const block = columnsBlock(count);
    const blocks = normaliseBlocks([block], EASEL_BLOCK_SCHEMA);
    expect(blocks[0]!.children).toHaveLength(count);
    const round = yDocToBlocks(blocksToYDoc(blocks));
    expect(round[0]!.type).toBe("columnList");
    expect(round[0]!.children).toHaveLength(count);
  });

  it("persists resized column widths", () => {
    const blocks = normaliseBlocks([columnsBlock(3)], EASEL_BLOCK_SCHEMA);
    blocks[0]!.children[0]!.props.width = 1.4;
    blocks[0]!.children[2]!.props.width = 0.6;
    const round = yDocToBlocks(blocksToYDoc(blocks));
    expect(round[0]!.children.map((column) => column.props.width)).toEqual([1.4, 1, 0.6]);
  });

  it("is accepted by the editor as inserted", () => {
    const editor = BlockNoteEditor.create({
      schema: easelSchemaWithColumns as any,
      initialContent: [columnsBlock(5)] as any,
    } as any) as any;
    expect(editor.document[0].type).toBe("columnList");
    expect(editor.document[0].children).toHaveLength(5);
  });
});

describe("new and changed block props", () => {
  const sample = normaliseBlocks(
    [
      {
        id: "code",
        type: "codeBlock",
        props: { language: "mermaid", caption: "Flow", wrap: true, view: "preview" },
        content: [{ type: "text", text: "graph TD\n  A-->B", styles: {} }],
      },
      {
        id: "embed",
        type: "embed",
        props: {
          url: "https://indify.co/widgets/live/clock/x",
          provider: "widget",
          height: 220,
          previewWidth: 320,
          textAlignment: "center",
          caption: "Clock",
        },
      },
      {
        id: "pdf",
        type: "pdf",
        props: {
          url: "/api/files/01J9ABCDEFGHJKMNPQRSTVWXYZ",
          name: "Spec.pdf",
          caption: "The spec",
          height: 800,
          previewWidth: 500,
        },
      },
      { id: "eq", type: "equation", props: { latex: "e^{i\\pi}+1=0" } },
    ],
    EASEL_BLOCK_SCHEMA,
  );

  it("survives blocks -> Y.Doc -> blocks", () => {
    const round = yDocToBlocks(blocksToYDoc(sample));
    expect(round).toEqual(sample);
    const byId = Object.fromEntries(round.map((block) => [block.id, block]));
    expect(byId.code!.props).toMatchObject({ language: "mermaid", wrap: true, view: "preview" });
    expect(byId.embed!.props).toMatchObject({ previewWidth: 320, height: 220, caption: "Clock" });
    expect(byId.pdf!.props).toMatchObject({ height: 800, name: "Spec.pdf" });
  });

  it("falls back to defaults for unknown values", () => {
    const [code] = normaliseBlocks(
      [{ type: "codeBlock", props: { view: "sideways", wrap: "nope" }, content: [] }],
      EASEL_BLOCK_SCHEMA,
    );
    expect(code!.props).toMatchObject({
      language: "text",
      view: "split",
      wrap: false,
      caption: "",
    });
  });

  it("feeds captions, file names and equations into search text", () => {
    const text = blocksToPlainText(sample);
    for (const piece of ["Flow", "Clock", "Spec.pdf", "The spec", "e^{i\\pi}+1=0", "A-->B"])
      expect(text).toContain(piece);
  });

  it("exports to Markdown and HTML", () => {
    const md = blocksToMarkdown(sample as any);
    expect(md).toContain("```mermaid\ngraph TD\n  A-->B\n```\n\n*Flow*");
    expect(md).toContain("[Spec.pdf](/api/files/01J9ABCDEFGHJKMNPQRSTVWXYZ)");
    expect(md).toContain("[Clock](https://indify.co/widgets/live/clock/x)");
    const html = blocksToHtml(sample as any);
    expect(html).toContain('<figure class="code"><pre><code class="language-mermaid">');
    expect(html).toContain("<figcaption>Flow</figcaption>");
    expect(html).toContain('width="320"');
    expect(html).toContain('<figure class="pdf"><a href="/api/files/01J9ABCDEFGHJKMNPQRSTVWXYZ">');
  });

  it("imports block equations from Markdown", () => {
    const blocks = markdownToBlocks("Intro\n\n$$\nE = mc^2\n$$\n\n$$a+b$$");
    expect(blocks.filter((b) => b.type === "equation").map((b) => b.props.latex)).toEqual([
      "E = mc^2",
      "a+b",
    ]);
  });
});

describe("markdown shortcuts", () => {
  it("only turns [] into a to-do at the start of a line", () => {
    const rules = (CheckListItem().extensions ?? []).flatMap((ext) => ext.inputRules ?? []);
    expect(rules).toHaveLength(2);
    const matches = (text: string) => rules.some((rule) => rule.find.test(text));
    expect(matches("[] ")).toBe(true);
    expect(matches("[x] ")).toBe(true);
    expect(matches("[ ] ")).toBe(true);
    expect(matches("see [] ")).toBe(false);
    expect(matches("done [x] ")).toBe(false);
  });

  it("uses the fixed to-do and toggle specs in the editor schema", () => {
    const specs = (easelSchemaWithColumns as any).blockSpecs;
    const todoRules = specs.checkListItem.extensions.flatMap((ext: any) => ext.inputRules ?? []);
    expect(todoRules.every((rule: any) => rule.find.source.startsWith("^"))).toBe(true);
    expect(specs.toggleListItem.config.content).toBe("inline");
    expect(specs.codeBlock.extensions.flatMap((ext: any) => ext.inputRules ?? [])).toHaveLength(1);
  });
});

describe("block helpers", () => {
  it("finds code languages by name and alias", () => {
    expect(languageName("ts")).toBe("TypeScript");
    expect(languageName("mermaid")).toBe("Mermaid");
    expect(languageName("text")).toBe("Plain Text");
    expect(filterLanguages("merm").map((l) => l.id)).toContain("mermaid");
    expect(filterLanguages("")[0]!.id).toBe("text");
    expect(isMermaid("mermaid")).toBe(true);
    expect(isMermaid("mmd")).toBe(true);
    expect(isMermaid("markdown")).toBe(false);
  });

  it("clamps embed and PDF heights", () => {
    expect(clampEmbedHeight(10)).toBe(80);
    expect(clampEmbedHeight(5000)).toBe(2000);
    expect(clampPdfHeight(100)).toBe(240);
    expect(clampPdfHeight(700.4)).toBe(700);
  });

  it("only opens the emoji menu after a word boundary", () => {
    expect(emojiTriggerValid("")).toBe(true);
    expect(emojiTriggerValid("Status ")).toBe(true);
    expect(emojiTriggerValid("(")).toBe(true);
    expect(emojiTriggerValid("10")).toBe(false);
    expect(emojiTriggerValid("https")).toBe(false);
    expect(EMOJI_QUERY.test("smi")).toBe(true);
    expect(EMOJI_QUERY.test("+1")).toBe(true);
    expect(EMOJI_QUERY.test("smile face")).toBe(false);
  });
});
