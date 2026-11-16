import type { Mark, Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { marqueeBlocks } from "../block-marquee";
import { liveView } from "../live-view";
import { MAX_CONTEXT_CHARS, MAX_PAGE_CHARS } from "./actions";
import { findBlock } from "./plugin";

/**
 * What the writing tools send with a request, read from the editor the person already has
 * open: the selected text as Markdown (so its formatting and block types survive the round
 * trip), a capped slice of the page around it, or the page itself for page-wide actions.
 */

export type SelectionTarget = {
  kind: "selection";
  /** The highlighted range. For whole blocks it runs from the first's start to the last's end. */
  from: number;
  to: number;
  /** Top-level blocks the selection touches, in order. */
  blockIds: string[];
  /** Whole blocks are being reworked (block-level replace); otherwise text inside one block. */
  whole: boolean;
  /** The selection as Markdown. */
  text: string;
};

export type CaretTarget = {
  kind: "caret";
  blockId: string;
  /** The caret's block is an empty paragraph, which a result replaces. */
  empty: boolean;
};

export type AiTarget = SelectionTarget | CaretTarget;

const wrap = (text: string, marks: readonly Mark[]): string => {
  if (!text.trim()) return text;
  let out = text;
  const names = new Set(marks.map((m) => m.type.name));
  if (names.has("code")) out = `\`${out}\``;
  if (names.has("bold") && names.has("italic")) out = `***${out}***`;
  else if (names.has("bold")) out = `**${out}**`;
  else if (names.has("italic")) out = `*${out}*`;
  if (names.has("strike")) out = `~~${out}~~`;
  const link = marks.find((m) => m.type.name === "link");
  if (link?.attrs.href) out = `[${out}](${link.attrs.href})`;
  return out;
};

/** Text with its inline formatting as Markdown, between two positions inside one block. */
export function sliceToMarkdown(doc: PMNode, from: number, to: number): string {
  let out = "";
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isText) {
      const start = Math.max(from, pos) - pos;
      const end = Math.min(to, pos + node.nodeSize) - pos;
      const text = (node.text ?? "").slice(start, end);
      // Spaces at the edges stay outside the markers, or "** bold**" stops being bold.
      const lead = /^\s*/.exec(text)?.[0] ?? "";
      const trail = /\s*$/.exec(text)?.[0] ?? "";
      const core = text.slice(lead.length, text.length - trail.length);
      out += lead + wrap(core, node.marks) + trail;
      return false;
    }
    if (node.type.name === "hardBreak") out += "\n";
    else if (node.type.spec.atom && node.isInline) out += node.textContent || "";
    return true;
  });
  return out;
}

/** The containers of the blocks a selection touches, outermost first, by id. */
function touchedBlockIds(view: EditorView, from: number, to: number): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  view.state.doc.nodesBetween(from, to, (node) => {
    if (node.type.name !== "blockContainer") return true;
    const id = node.attrs.id as string;
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
    // Children are part of their parent block's markdown.
    return false;
  });
  return ids;
}

/** Content range (first character to last) of a block container. */
function contentRange(container: { pos: number; node: PMNode }): { from: number; to: number } {
  const content = container.node.firstChild;
  const start = container.pos + 2;
  return { from: start, to: start + (content?.content.size ?? 0) };
}

/**
 * The selection as something the writing tools can work on, or null when there is nothing
 * textual selected (a collapsed caret, an image, a table cell range).
 */
export function selectionTarget(editor: any): SelectionTarget | null {
  const view = liveView(editor);
  if (!view) return null;
  const marquee = marqueeBlocks(editor) as { id: string }[];
  if (marquee.length)
    return wholeBlocks(
      editor,
      view,
      marquee.map((b) => b.id),
    );
  const { selection, doc } = view.state;
  if (selection.empty || "$anchorCell" in selection) return null;
  if (selection instanceof NodeSelection) {
    const id = selection.node.type.name === "blockContainer" ? selection.node.attrs.id : null;
    return id ? wholeBlocks(editor, view, [id]) : null;
  }
  const { from, to } = selection;
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);
  if (!$from.parent.isTextblock || !$to.parent.isTextblock) {
    const ids = touchedBlockIds(view, from, to);
    return ids.length ? wholeBlocks(editor, view, ids) : null;
  }
  if ($from.parent === $to.parent) {
    // Inside one block. Selecting all of it is the same as selecting the block.
    const start = $from.start();
    const end = $from.end();
    const text = sliceToMarkdown(doc, from, to);
    if (!text.trim()) return null;
    const containerId = $from.node($from.depth - 1)?.attrs?.id as string | undefined;
    if (!containerId) return null;
    const type = $from.parent.type.name;
    if (from <= start && to >= end && type !== "paragraph" && type !== "codeBlock")
      return wholeBlocks(editor, view, [containerId]);
    return { kind: "selection", from, to, blockIds: [containerId], whole: false, text };
  }
  return wholeBlocks(editor, view, touchedBlockIds(view, from, to));
}

/**
 * Whole blocks as something to work on, for "Ask AI" in a block's handle menu: the blocks picked
 * by a marquee when this one is among them, otherwise just this one.
 */
export function blocksTarget(editor: any, blockId: string): SelectionTarget | null {
  const view = liveView(editor);
  if (!view) return null;
  const marquee = (marqueeBlocks(editor) as { id: string }[]).map((b) => b.id);
  return wholeBlocks(editor, view, marquee.includes(blockId) ? marquee : [blockId]);
}

function wholeBlocks(editor: any, view: EditorView, ids: string[]): SelectionTarget | null {
  const blocks = ids.map((id) => editor.getBlock(id)).filter(Boolean);
  if (!blocks.length) return null;
  let text = "";
  try {
    text = String(editor.blocksToMarkdownLossy(blocks) ?? "").trim();
  } catch {
    text = "";
  }
  if (!text) return null;
  const first = findBlock(view.state.doc, blocks[0].id);
  const last = findBlock(view.state.doc, blocks[blocks.length - 1].id);
  if (!first || !last) return null;
  const from = contentRange(first).from;
  const lastEnd = last.pos + last.node.nodeSize - 1;
  return {
    kind: "selection",
    from,
    to: Math.max(from, lastEnd),
    blockIds: blocks.map((b: any) => b.id),
    whole: true,
    text,
  };
}

/** The caret's block, for drafting. */
export function caretTarget(editor: any): CaretTarget | null {
  let block: any;
  try {
    block = editor.getTextCursorPosition()?.block;
  } catch {
    return null;
  }
  if (!block) return null;
  const empty =
    block.type === "paragraph" &&
    Array.isArray(block.content) &&
    block.content.length === 0 &&
    !block.children?.length;
  return { kind: "caret", blockId: block.id, empty };
}

const markdownOf = (editor: any, blocks: any[]): string => {
  if (!blocks.length) return "";
  try {
    return String(editor.blocksToMarkdownLossy(blocks) ?? "");
  } catch {
    return "";
  }
};

/** Drops one block (and everything inside it) from a block tree. */
const without = (blocks: any[], id: string | null): any[] =>
  id
    ? blocks
        .filter((b) => b.id !== id)
        .map((b) => (b.children?.length ? { ...b, children: without(b.children, id) } : b))
    : blocks;

/** The page as Markdown, capped, optionally without one block (an AI block's own output). */
export function pageText(editor: any, options: { exclude?: string | null; max?: number } = {}) {
  const blocks = without((editor.document as any[]) ?? [], options.exclude ?? null);
  const text = markdownOf(editor, blocks).trim();
  const max = options.max ?? MAX_PAGE_CHARS;
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * The page around some blocks: what comes before them (most of the budget, since that is the
 * voice to match) and a little after, never the blocks themselves.
 */
export function surroundingText(editor: any, blockIds: string[], budget = MAX_CONTEXT_CHARS) {
  const top = (editor.document as any[]) ?? [];
  const index = (id: string) => top.findIndex((b) => b.id === id || containsBlock(b, id));
  const first = index(blockIds[0] ?? "");
  const last = index(blockIds[blockIds.length - 1] ?? "");
  if (first === -1) return "";
  const before = markdownOf(editor, top.slice(Math.max(0, first - 12), first));
  const after = markdownOf(editor, top.slice(last + 1, last + 5));
  const beforeBudget = Math.round(budget * 0.7);
  const head = before.length > beforeBudget ? `…${before.slice(-beforeBudget)}` : before;
  const restBudget = budget - head.length;
  const tail = after.length > restBudget ? `${after.slice(0, Math.max(0, restBudget))}…` : after;
  return [head.trim(), tail.trim() ? `[…the selection is here…]\n\n${tail.trim()}` : ""]
    .filter(Boolean)
    .join("\n\n");
}

function containsBlock(block: any, id: string): boolean {
  return (block.children ?? []).some((c: any) => c.id === id || containsBlock(c, id));
}

/** Text up to and including the caret's block, for "Continue writing". */
export function textBefore(editor: any, blockId: string, budget = MAX_CONTEXT_CHARS) {
  const top = (editor.document as any[]) ?? [];
  const index = top.findIndex((b) => b.id === blockId || containsBlock(b, blockId));
  const upto = index === -1 ? top : top.slice(Math.max(0, index - 20), index + 1);
  const text = markdownOf(editor, upto).trim();
  return text.length > budget ? `…${text.slice(-budget)}` : text;
}

/** The person's date in words, so "next week" in a draft means something. */
export const todayText = () =>
  new Date().toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
