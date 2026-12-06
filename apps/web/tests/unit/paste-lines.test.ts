import { insertLineBlocks } from "@/editor/insert-lines";
import {
  linkSegments,
  looksLikeIndentedCode,
  looksLikeMarkdown,
  oneLine,
  plainLinesToBlocks,
  plainPasteText,
  splitTitlePaste,
} from "@/editor/paste-lines";
import { easelSchemaWithColumns } from "@/editor/schema";
import { BlockNoteEditor, blockToNode, docToBlocks } from "@blocknote/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";

const shape = (text: string, currentType?: string) =>
  plainLinesToBlocks(text, currentType).map((block) => {
    const out: Record<string, unknown> = { type: block.type, text: block.text };
    if (block.checked !== undefined) out.checked = block.checked;
    if (block.start !== undefined) out.start = block.start;
    return out;
  });

const p = (text: string) => ({ type: "paragraph", text });
const bullet = (text: string) => ({ type: "bulletListItem", text });
const numbered = (text: string, start?: number) =>
  start === undefined
    ? { type: "numberedListItem", text }
    : { type: "numberedListItem", text, start };
const todo = (text: string, checked = false) => ({ type: "checkListItem", text, checked });

describe("plainLinesToBlocks", () => {
  it("makes each line its own paragraph and skips blank lines", () => {
    expect(shape("First line\nSecond line\n\nThird line\n")).toEqual([
      p("First line"),
      p("Second line"),
      p("Third line"),
    ]);
  });

  it("normalises Windows and old Mac line endings", () => {
    expect(shape("One\r\nTwo\rThree")).toEqual([p("One"), p("Two"), p("Three")]);
  });

  it("turns bullet glyphs and dashes into bullets", () => {
    expect(shape("• Apples\n– Pears\n- Plums\n* Figs\n•Dates")).toEqual([
      bullet("Apples"),
      bullet("Pears"),
      bullet("Plums"),
      bullet("Figs"),
      bullet("Dates"),
    ]);
  });

  it("leaves dashes and asterisks that aren't markers alone", () => {
    expect(shape("-5 degrees overnight\n*important* note")).toEqual([
      p("-5 degrees overnight"),
      p("*important* note"),
    ]);
  });

  it("turns 1. and 1) into numbered items and keeps a list's first number", () => {
    expect(shape("1. Plan\n2) Build")).toEqual([numbered("Plan"), numbered("Build")]);
    expect(shape("Steps\n3. Ship\n4. Celebrate")).toEqual([
      p("Steps"),
      numbered("Ship", 3),
      numbered("Celebrate"),
    ]);
    expect(shape("1.5 million people\n2024. A year")).toEqual([
      p("1.5 million people"),
      p("2024. A year"),
    ]);
  });

  it("turns boxes into to-dos, ticked or not", () => {
    expect(shape("☐ Call Sam\n[ ] Book room\n- [ ] Draft agenda\n☑ Send invoice")).toEqual([
      todo("Call Sam"),
      todo("Book room"),
      todo("Draft agenda"),
      todo("Send invoice", true),
    ]);
    expect(shape("✓ Tests pass\n[x] Merged\n[X] Deployed\n✔\uFE0F Announced\n✅ Done")).toEqual([
      todo("Tests pass", true),
      todo("Merged", true),
      todo("Deployed", true),
      todo("Announced", true),
      todo("Done", true),
    ]);
  });

  it("continues the list the caret is in for unmarked lines", () => {
    expect(shape("milk\neggs\nbread", "bulletListItem")).toEqual([
      bullet("milk"),
      bullet("eggs"),
      bullet("bread"),
    ]);
    expect(shape("Call Sam\nBook room", "checkListItem")).toEqual([
      todo("Call Sam"),
      todo("Book room"),
    ]);
    expect(shape("Plan\nBuild", "numberedListItem")).toEqual([numbered("Plan"), numbered("Build")]);
    expect(shape("Intro\nBody", "heading")).toEqual([p("Intro"), p("Body")]);
  });

  it("never joins the lines of a list pasted into a list", () => {
    const long = "call the plumber about the leak under the kitchen sink";
    expect(
      shape(`${long}\npick up the dry cleaning before the shop closes`, "checkListItem"),
    ).toEqual([todo(long), todo("pick up the dry cleaning before the shop closes")]);
  });

  it("joins hard-wrapped prose back into one paragraph", () => {
    const text = [
      "The quarterly results were stronger than the board had expected, with",
      "revenue up eleven percent and costs held flat across every region we",
      "operate in.",
      "Next quarter we plan to hire.",
    ].join("\n");
    expect(shape(text)).toEqual([
      p(
        "The quarterly results were stronger than the board had expected, with revenue up eleven percent and costs held flat across every region we operate in.",
      ),
      p("Next quarter we plan to hire."),
    ]);
  });

  it("joins a wrapped bullet's continuation onto it, hanging indent and all", () => {
    expect(
      shape(
        "• Increase revenue by focusing our sales team on the\n  enterprise segment\n• Hire two engineers",
      ),
    ).toEqual([
      bullet("Increase revenue by focusing our sales team on the enterprise segment"),
      bullet("Hire two engineers"),
    ]);
  });

  it("keeps the hyphen of a word wrapped at one and drops soft hyphens", () => {
    const wrapped = shape(
      "We shipped the long-awaited export feature together with a well-\nknown partner",
    );
    expect(wrapped).toEqual([
      p("We shipped the long-awaited export feature together with a well-known partner"),
    ]);
    expect(
      shape("The committee discussed the proposal at considerable infor\u00ad\nmation length"),
    ).toEqual([p("The committee discussed the proposal at considerable information length")]);
  });

  it("does not join short lines, finished sentences or capitalised lines", () => {
    expect(shape("milk\neggs\nbread")).toEqual([p("milk"), p("eggs"), p("bread")]);
    expect(
      shape(
        "This sentence is long enough to look wrapped but it ends here.\nthen a new one starts",
      ),
    ).toEqual([
      p("This sentence is long enough to look wrapped but it ends here."),
      p("then a new one starts"),
    ]);
    expect(
      shape("This line is long enough to look like it was wrapped by the\nTerminal at the edge"),
    ).toEqual([
      p("This line is long enough to look like it was wrapped by the"),
      p("Terminal at the edge"),
    ]);
  });

  it("does not join across a blank line", () => {
    expect(
      shape("This line is long enough to look like it was wrapped by the\n\nnext paragraph"),
    ).toEqual([
      p("This line is long enough to look like it was wrapped by the"),
      p("next paragraph"),
    ]);
  });

  it("does not join terminal output laid out in columns or indented beneath a line", () => {
    const ls = [
      "drwxr-xr-x  5 thomas  staff   160 Nov 13 10:00 src",
      "drwxr-xr-x  3 thomas  staff    96 Nov 13 10:00 tests",
    ].join("\n");
    expect(shape(ls).map((block) => block.text)).toEqual(ls.split("\n"));
    const trace = [
      "TypeError: Cannot read properties of undefined (reading 'id')",
      "    at render (/app/src/page.tsx:10:5)",
      "    at main (/app/src/index.ts:3:1)",
    ].join("\n");
    expect(shape(trace)).toHaveLength(3);
  });

  it("applies a marker on a line of its own to the next line", () => {
    expect(shape("•\nApples\n•\nPears")).toEqual([bullet("Apples"), bullet("Pears")]);
    expect(shape("1.\nIntroduction")).toEqual([numbered("Introduction")]);
    expect(shape("☐\n\nLater")).toEqual([todo(""), p("Later")]);
  });

  it("marks which lines carried their own marker", () => {
    expect(plainLinesToBlocks("Plain\n• Marked", "bulletListItem").map((b) => b.marked)).toEqual([
      false,
      true,
    ]);
  });
});

describe("indentation as nesting", () => {
  const depths = (text: string, type?: string) =>
    plainLinesToBlocks(text, type).map((block) => `${block.text}:${block.depth ?? 0}`);

  it("nests tab-indented lines under the line above", () => {
    expect(depths("Parent\n\tChild\n\t\tGrand\nNext")).toEqual([
      "Parent:0",
      "Child:1",
      "Grand:2",
      "Next:0",
    ]);
  });

  it("nests indented list items under a list item, tabs or spaces", () => {
    expect(depths("- a\n  - b\n    - c\n- d")).toEqual(["a:0", "b:1", "c:2", "d:0"]);
    expect(depths("- a\n\t- b\n\t- c")).toEqual(["a:0", "b:1", "c:1"]);
  });

  it("leaves space-indented lines under plain text flat", () => {
    expect(depths("Intro:\n  - a\n  - b")).toEqual(["Intro::0", "a:0", "b:0"]);
    expect(depths("ls output\n    indented")).toEqual(["ls output:0", "indented:0"]);
  });

  it("never nests more than one level at a time, and a first line is top level", () => {
    expect(depths("\t- a\n- b")).toEqual(["a:0", "b:0"]);
    expect(depths("- a\n\t\t\t- deep")).toEqual(["a:0", "deep:1"]);
  });
});

describe("oneLine", () => {
  it("joins pasted lines with single spaces", () => {
    expect(oneLine("Team offsite\r\n\n  Friday \n")).toBe("Team offsite Friday");
  });
});

describe("looksLikeMarkdown", () => {
  it("spots fences, headings, tables, quotes, links and emphasis", () => {
    for (const text of [
      "```js\nconst a = 1;\n```",
      "# Title\nBody",
      "Intro\n## Section\nMore",
      "| a | b |\n| - | - |\n| 1 | 2 |",
      "> quoted\n> reply",
      "See [the docs](https://example.com)\nThanks",
      "This is **important**\nreally",
      "Run `pnpm install`\nthen start",
      "Above\n---\nBelow",
    ])
      expect(looksLikeMarkdown(text), text).toBe(true);
  });

  it("treats ordinary lines, lists and to-dos as plain text", () => {
    for (const text of [
      "Meeting notes\nAttendees: Sam, Ada",
      "• Apples\n• Pears",
      "- Apples\n- Pears",
      "1. Plan\n2. Build",
      "[ ] Call Sam\n[x] Send invoice",
      "#1 priority\nship it",
      "snake_case_name and __init__.py\nnext",
      "2 * 3 = 6\n4 * 5 = 20",
      "> app@1.0.0 build\n> next build\nCompiled successfully",
      "$ pnpm build\n> next build\ndone",
    ])
      expect(looksLikeMarkdown(text), text).toBe(false);
  });
});

const clipboard = (data: Record<string, string>, files = 0) => ({
  types: Object.keys(data),
  getData: (type: string) => data[type] ?? "",
  files: { length: files },
});

describe("plainPasteText", () => {
  it("takes multi-line plain text", () => {
    expect(plainPasteText(clipboard({ "text/plain": "One\nTwo" }))).toBe("One\nTwo");
  });

  it("leaves single lines, rich pastes, files, editor code and Markdown alone", () => {
    expect(plainPasteText(clipboard({ "text/plain": "One line" }))).toBeNull();
    expect(plainPasteText(clipboard({ "text/plain": "\n \n" }))).toBeNull();
    expect(
      plainPasteText(clipboard({ "text/plain": "One\nTwo", "text/html": "<p>One</p><p>Two</p>" })),
    ).toBeNull();
    expect(plainPasteText(clipboard({ "text/plain": "One\nTwo", Files: "" }, 1))).toBeNull();
    expect(
      plainPasteText(clipboard({ "text/plain": "a\nb", "vscode-editor-data": "{}" })),
    ).toBeNull();
    expect(plainPasteText(clipboard({ "text/plain": "# Title\nBody" }))).toBeNull();
    expect(plainPasteText(null)).toBeNull();
  });
});

describe("splitTitlePaste", () => {
  it("makes the first line the title and passes the rest on", () => {
    expect(splitTitlePaste("Team offsite\nDate: Friday\n• Book venue")).toEqual({
      title: "Team offsite",
      body: "Date: Friday\n• Book venue",
    });
  });

  it("skips leading blank lines and strips a bullet, box or heading marker", () => {
    expect(splitTitlePaste("\n\n  • Groceries \nmilk")).toEqual({
      title: "Groceries",
      body: "milk",
    });
    expect(splitTitlePaste("# Launch plan\nGoals")).toEqual({
      title: "Launch plan",
      body: "Goals",
    });
    expect(splitTitlePaste("☐ Call Sam\n☐ Book room")).toEqual({
      title: "Call Sam",
      body: "☐ Book room",
    });
    expect(splitTitlePaste("1. Introduction\nText")?.title).toBe("1. Introduction");
  });

  it("returns no body for a line with a trailing break, and null for one line", () => {
    expect(splitTitlePaste("Roadmap\n")).toEqual({ title: "Roadmap", body: "" });
    expect(splitTitlePaste("Roadmap\r\n\r\n")).toEqual({ title: "Roadmap", body: "" });
    expect(splitTitlePaste("Roadmap")).toBeNull();
    expect(splitTitlePaste("\n \n")).toBeNull();
  });
});

describe("linkSegments", () => {
  it("finds web addresses and leaves sentence punctuation outside them", () => {
    expect(linkSegments("See https://example.com/a, then (https://example.com/b).")).toEqual([
      { text: "See " },
      { text: "https://example.com/a", href: "https://example.com/a" },
      { text: ", then (" },
      { text: "https://example.com/b", href: "https://example.com/b" },
      { text: ")." },
    ]);
    expect(linkSegments("https://en.wikipedia.org/wiki/Foo_(bar)")).toEqual([
      {
        text: "https://en.wikipedia.org/wiki/Foo_(bar)",
        href: "https://en.wikipedia.org/wiki/Foo_(bar)",
      },
    ]);
    expect(linkSegments("no links here")).toEqual([{ text: "no links here" }]);
  });
});

const editor = BlockNoteEditor.create({ schema: easelSchemaWithColumns as any }) as any;
const pmSchema = editor.pmSchema;

type Spec = {
  id: string;
  type?: string;
  text?: string;
  props?: any;
  children?: Spec[];
  content?: any;
};

const toPartial = (spec: Spec): any => ({
  id: spec.id,
  type: spec.type ?? "paragraph",
  props: spec.props ?? {},
  content: spec.content ?? (spec.text ? [{ type: "text", text: spec.text, styles: {} }] : []),
  children: (spec.children ?? []).map(toPartial),
});

function docOf(specs: Spec[]): PMNode {
  return pmSchema.nodes.doc.create(
    null,
    pmSchema.nodes.blockGroup.create(
      null,
      specs.map((spec) => blockToNode(toPartial(spec), pmSchema)),
    ),
  );
}

function contentStart(doc: PMNode, id: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found !== -1) return false;
    if (node.type.name === "blockContainer" && node.attrs.id === id) found = pos + 2;
    return found === -1;
  });
  if (found === -1) throw new Error(`no block ${id}`);
  return found;
}

/** A state with the caret `offset` characters into block `id`, or a range to `to`. */
function stateAt(specs: Spec[], id: string, offset: number, to?: { id: string; offset: number }) {
  const doc = docOf(specs);
  const from = contentStart(doc, id) + offset;
  const head = to ? contentStart(doc, to.id) + to.offset : from;
  return EditorState.create({ doc, selection: TextSelection.create(doc, from, head) });
}

const inlineText = (content: any): string =>
  Array.isArray(content)
    ? content
        .map((node: any) =>
          node.type === "text"
            ? node.text
            : node.type === "link"
              ? inlineText(node.content)
              : `<${node.type}>`,
        )
        .join("")
    : "";

type Out = { id?: string; type: string; text: string; checked?: boolean; children?: Out[] };

function outline(blocks: any[], ids: Map<string, string>): Out[] {
  return blocks.map((block) => {
    const out: Out = { type: block.type, text: inlineText(block.content) };
    const known = ids.get(block.id);
    if (known) out.id = known;
    if (block.type === "checkListItem") out.checked = block.props.checked;
    if (block.children.length) out.children = outline(block.children, ids);
    return out;
  });
}

function paste(state: EditorState, text: string, ids: string[] = []) {
  const tr = state.tr;
  const blocks = plainLinesToBlocks(text, state.selection.$from.parent.type.name);
  const done = insertLineBlocks(tr, blocks, {
    leadingBreak: /^\n/.test(text),
    trailingBreak: /\n$/.test(text),
  });
  const next = state.apply(tr);
  const caret = next.selection.$from;
  return {
    done,
    blocks: outline(docToBlocks(next.doc, pmSchema), new Map(ids.map((id) => [id, id]))),
    caretIn: caret.parent.textContent,
    caretOffset: caret.parentOffset,
    steps: tr.steps.length,
  };
}

describe("insertLineBlocks nesting", () => {
  it("nests indented lines under the one above, as one step, with the caret on the last", () => {
    const result = paste(
      stateAt([{ id: "a", text: "" }], "a", 0),
      "- Plan\n\t- Book venue\n\t\t- Call Sam\n- Next",
      ["a"],
    );
    expect(result.blocks).toEqual([
      {
        id: "a",
        type: "bulletListItem",
        text: "Plan",
        children: [
          {
            type: "bulletListItem",
            text: "Book venue",
            children: [{ type: "bulletListItem", text: "Call Sam" }],
          },
        ],
      },
      { type: "bulletListItem", text: "Next" },
    ]);
    expect(result.caretIn).toBe("Next");
    expect(result.steps).toBe(1);
  });

  it("keeps the current block's own nested blocks", () => {
    const result = paste(
      stateAt([{ id: "a", text: "Top", children: [{ id: "k", text: "kid" }] }], "a", 3),
      "\n- x\n\t- y",
      ["a", "k"],
    );
    expect(result.blocks[0]).toMatchObject({ id: "a", text: "Top" });
    expect(JSON.stringify(result.blocks)).toContain("kid");
  });
});

describe("insertLineBlocks", () => {
  it("puts the first line at the caret and the rest after it, caret at the end", () => {
    const result = paste(stateAt([{ id: "a", text: "Notes: " }], "a", 7), "first\nSecond\nThird", [
      "a",
    ]);
    expect(result.done).toBe(true);
    expect(result.blocks).toEqual([
      { id: "a", type: "paragraph", text: "Notes: first" },
      { type: "paragraph", text: "Second" },
      { type: "paragraph", text: "Third" },
    ]);
    expect(result.caretIn).toBe("Third");
    expect(result.caretOffset).toBe(5);
  });

  it("is a single replace step, so one undo removes the paste", () => {
    expect(paste(stateAt([{ id: "a", text: "x" }], "a", 1), "one\ntwo\nthree").steps).toBe(1);
  });

  it("ends the last pasted line with what followed the caret", () => {
    const result = paste(stateAt([{ id: "a", text: "Hello world" }], "a", 6), "big\nwide", ["a"]);
    expect(result.blocks).toEqual([
      { id: "a", type: "paragraph", text: "Hello big" },
      { type: "paragraph", text: "wideworld" },
    ]);
    expect(result.caretIn).toBe("wideworld");
    expect(result.caretOffset).toBe(4);
  });

  it("keeps what followed the caret on its own line when the text ended with a break", () => {
    const result = paste(stateAt([{ id: "a", text: "Existing" }], "a", 0), "One\nTwo\n", ["a"]);
    expect(result.blocks).toEqual([
      { type: "paragraph", text: "One" },
      { type: "paragraph", text: "Two" },
      { id: "a", type: "paragraph", text: "Existing" },
    ]);
  });

  it("continues a to-do list instead of gluing lines onto the to-do", () => {
    const result = paste(
      stateAt([{ id: "t", type: "checkListItem", text: "Send invoice" }], "t", 12),
      "Call Sam\nBook room",
      ["t"],
    );
    expect(result.blocks).toEqual([
      { id: "t", type: "checkListItem", text: "Send invoice", checked: false },
      { type: "checkListItem", text: "Call Sam", checked: false },
      { type: "checkListItem", text: "Book room", checked: false },
    ]);
    expect(result.caretIn).toBe("Book room");
  });

  it("still pastes into the middle of a list item at the caret", () => {
    const result = paste(
      stateAt([{ id: "t", type: "checkListItem", text: "Send  invoice" }], "t", 5),
      "the\nBook room",
      ["t"],
    );
    expect(result.blocks).toEqual([
      { id: "t", type: "checkListItem", text: "Send the", checked: false },
      { type: "checkListItem", text: "Book room invoice", checked: false },
    ]);
  });

  it("starts a new block when the text begins with a line break", () => {
    const result = paste(stateAt([{ id: "a", text: "Intro" }], "a", 5), "\nOne\nTwo", ["a"]);
    expect(result.blocks).toEqual([
      { id: "a", type: "paragraph", text: "Intro" },
      { type: "paragraph", text: "One" },
      { type: "paragraph", text: "Two" },
    ]);
  });

  it("turns an empty block into the first line's kind of block", () => {
    const result = paste(stateAt([{ id: "e" }], "e", 0), "☑ Done thing\n☐ Open thing", ["e"]);
    expect(result.blocks).toEqual([
      { id: "e", type: "checkListItem", text: "Done thing", checked: true },
      { type: "checkListItem", text: "Open thing", checked: false },
    ]);
  });

  it("keeps an empty heading a heading for an unmarked first line", () => {
    const result = paste(
      stateAt([{ id: "h", type: "heading", props: { level: 2 } }], "h", 0),
      "Plan\nDetails",
      ["h"],
    );
    expect(result.blocks).toEqual([
      { id: "h", type: "heading", text: "Plan" },
      { type: "paragraph", text: "Details" },
    ]);
  });

  it("starts a new block for a marked first line after text of another kind", () => {
    const result = paste(stateAt([{ id: "a", text: "Groceries:" }], "a", 10), "• Milk\n• Eggs", [
      "a",
    ]);
    expect(result.blocks).toEqual([
      { id: "a", type: "paragraph", text: "Groceries:" },
      { type: "bulletListItem", text: "Milk" },
      { type: "bulletListItem", text: "Eggs" },
    ]);
  });

  it("keeps nested blocks with their block and keeps inline content", () => {
    const state = stateAt(
      [
        {
          id: "b",
          type: "bulletListItem",
          content: [
            { type: "text", text: "Ask ", styles: { bold: true } },
            {
              type: "mention",
              props: {
                kind: "user",
                id: "u1",
                label: "",
                date: "",
                reminder: "",
                remindUser: "",
                url: "",
                threadId: "",
              },
            },
            { type: "text", text: " today", styles: {} },
          ],
          children: [{ id: "c", type: "bulletListItem", text: "child" }],
        },
      ],
      "b",
      5,
    );
    const result = paste(state, "x\ny", ["b", "c"]);
    expect(result.blocks).toEqual([
      {
        id: "b",
        type: "bulletListItem",
        text: "Ask <mention>x",
        children: [{ id: "c", type: "bulletListItem", text: "child" }],
      },
      { type: "bulletListItem", text: "y today" },
    ]);
    const tr = state.tr;
    insertLineBlocks(tr, plainLinesToBlocks("x\ny", "bulletListItem"), {});
    const [first] = docToBlocks(state.apply(tr).doc, pmSchema) as any[];
    expect(first.content[0]).toEqual({ type: "text", text: "Ask ", styles: { bold: true } });
  });

  it("puts whole lines above a block when pasted at its start", () => {
    const state = stateAt(
      [
        {
          id: "b",
          type: "bulletListItem",
          text: "Existing",
          children: [{ id: "c", type: "bulletListItem", text: "child" }],
        },
      ],
      "b",
      0,
    );
    expect(paste(state, "One\nTwo\n", ["b", "c"]).blocks).toEqual([
      { type: "bulletListItem", text: "One" },
      { type: "bulletListItem", text: "Two" },
      {
        id: "b",
        type: "bulletListItem",
        text: "Existing",
        children: [{ id: "c", type: "bulletListItem", text: "child" }],
      },
    ]);
  });

  it("replaces a selection, even one across blocks", () => {
    const result = paste(
      stateAt(
        [
          { id: "a", text: "Keep this" },
          { id: "b", text: "drop that" },
        ],
        "a",
        5,
        { id: "b", offset: 4 },
      ),
      "One\nTwo",
      ["a"],
    );
    expect(result.blocks).toEqual([
      { id: "a", type: "paragraph", text: "Keep One" },
      { type: "paragraph", text: "Two that" },
    ]);
  });

  it("links web addresses in the pasted lines", () => {
    const state = stateAt([{ id: "a" }], "a", 0);
    const tr = state.tr;
    insertLineBlocks(tr, plainLinesToBlocks("Docs\nSee https://example.com/x."), {});
    const blocks = docToBlocks(state.apply(tr).doc, pmSchema) as any[];
    expect(blocks[1].content).toEqual([
      { type: "text", text: "See ", styles: {} },
      {
        type: "link",
        href: "https://example.com/x",
        content: [{ type: "text", text: "https://example.com/x", styles: {} }],
      },
      { type: "text", text: ".", styles: {} },
    ]);
  });

  it("gives every new block an id of its own", () => {
    const state = stateAt([{ id: "a" }], "a", 0);
    const tr = state.tr;
    insertLineBlocks(tr, plainLinesToBlocks("A\nB\nC"), {});
    const ids = (docToBlocks(state.apply(tr).doc, pmSchema) as any[]).map((block) => block.id);
    expect(ids[0]).toBe("a");
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every(Boolean)).toBe(true);
  });

  it("refuses a caret outside ordinary text, changing nothing", () => {
    const state = stateAt([{ id: "k", type: "codeBlock", text: "let a" }], "k", 5);
    const tr = state.tr;
    expect(insertLineBlocks(tr, plainLinesToBlocks("x\ny"), {})).toBe(false);
    expect(tr.steps).toHaveLength(0);
  });
});

describe("looksLikeIndentedCode", () => {
  it("spots indented code but not prose, outlines or lists", () => {
    expect(looksLikeIndentedCode("function a() {\n  return 1;\n\n  // x\n}")).toBe(true);
    expect(looksLikeIndentedCode("def f(x):\n    return x")).toBe(true);
    expect(looksLikeIndentedCode("Parent\n\tChild\n\t\tGrand")).toBe(false);
    expect(looksLikeIndentedCode("- a\n  - b {")).toBe(false);
    expect(looksLikeIndentedCode("Notes:\n  keep this\n  and that")).toBe(false);
    expect(looksLikeIndentedCode("one line {")).toBe(false);
  });
});
