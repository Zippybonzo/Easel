import { TextSelection } from "@tiptap/pm/state";
import { undoBoundary } from "../insert-lines";
import { liveView } from "../live-view";
import type { AiTarget } from "./context";
import { type PartialBlock, isSingleParagraph, markdownToBlocks } from "./markdown-blocks";
import { findBlock } from "./plugin";

/**
 * Puts an accepted result into the page as one undo step: the change and its removal of the
 * original happen in a single transaction between two undo boundaries, so Cmd+Z gives the
 * original back exactly. Returns false when the target is gone (someone deleted it).
 */

export type Placement = "replace" | "insert";

const withoutEmpty = (blocks: PartialBlock[]) =>
  blocks.length ? blocks : [{ type: "paragraph", props: {}, content: [] } as PartialBlock];

function focusEnd(editor: any, blockId: string | undefined) {
  if (!blockId) return;
  try {
    editor.setTextCursorPosition(blockId, "end");
  } catch {
    try {
      editor.setTextCursorPosition(blockId, "start");
    } catch {}
  }
}

export function applyResult(
  editor: any,
  target: AiTarget,
  markdown: string,
  placement: Placement,
): boolean {
  const view = liveView(editor);
  if (!view || !editor.isEditable) return false;
  const blocks = withoutEmpty(markdownToBlocks(markdown));
  let lastId: string | undefined;
  let ok = false;
  undoBoundary(editor);
  try {
    editor.transact((tr: any) => {
      if (target.kind === "caret") {
        const anchor = editor.getBlock(target.blockId);
        if (!anchor) return;
        const inserted =
          target.empty && isBlankParagraph(anchor)
            ? editor.replaceBlocks([anchor.id], blocks).insertedBlocks
            : editor.insertBlocks(blocks, anchor.id, "after");
        lastId = inserted[inserted.length - 1]?.id;
        ok = true;
        return;
      }
      const present = target.blockIds.filter((id) => editor.getBlock(id));
      if (!present.length) return;
      const lastBlock = present[present.length - 1] as string;
      if (placement === "insert") {
        const inserted = editor.insertBlocks(blocks, lastBlock, "after");
        lastId = inserted[inserted.length - 1]?.id;
        ok = true;
        return;
      }
      if (target.whole) {
        const { insertedBlocks } = editor.replaceBlocks(present, blocks);
        lastId = insertedBlocks[insertedBlocks.length - 1]?.id;
        ok = true;
        return;
      }
      // Text inside one block: the first paragraph replaces the selected text in place (the
      // block keeps its type, colour and children); anything more goes in under the block.
      const block = findBlock(tr.doc, lastBlock);
      if (!block) return;
      const contentStart = block.pos + 2;
      const contentEnd = contentStart + (block.node.firstChild?.content.size ?? 0);
      const from = Math.max(contentStart, Math.min(target.from, contentEnd));
      const to = Math.max(from, Math.min(target.to, contentEnd));
      const [first, ...rest] = blocks;
      const inline = first && (first.type === "paragraph" || isSingleParagraph([first]));
      if (inline && first && Array.isArray(first.content)) {
        tr.setSelection(TextSelection.create(tr.doc, from, to));
        editor.insertInlineContent(first.content, { updateSelection: true });
        if (rest.length) {
          const inserted = editor.insertBlocks(rest, lastBlock, "after");
          lastId = inserted[inserted.length - 1]?.id;
        }
      } else {
        tr.delete(from, to);
        const inserted = editor.insertBlocks(blocks, lastBlock, "after");
        lastId = inserted[inserted.length - 1]?.id;
        const emptied =
          block.node.firstChild?.type.name === "paragraph" &&
          block.node.childCount === 1 &&
          (block.node.firstChild?.content.size ?? 0) === to - from;
        if (emptied) editor.removeBlocks([lastBlock]);
      }
      ok = true;
    });
    if (lastId) focusEnd(editor, lastId);
    else editor.focus();
  } finally {
    undoBoundary(editor);
  }
  return ok;
}

const isBlankParagraph = (block: any) =>
  block?.type === "paragraph" &&
  (!Array.isArray(block.content) || block.content.length === 0) &&
  !block.children?.length;

/** An edit the agent suggested, applied through the editor. False when its block is gone. */
export function applySuggestedEdit(
  editor: any,
  edit: { kind: "replace" | "insert_after" | "delete"; blockId: string | null; after: string },
  options: { boundary?: boolean } = {},
): boolean {
  if (!liveView(editor) || !editor.isEditable) return false;
  const boundary = options.boundary !== false;
  const blocks = withoutEmpty(markdownToBlocks(edit.after));
  let ok = false;
  let lastId: string | undefined;
  if (boundary) undoBoundary(editor);
  try {
    editor.transact(() => {
      if (edit.kind === "insert_after") {
        if (!edit.blockId) {
          const first = editor.document[0];
          if (!first) return;
          const inserted = editor.insertBlocks(blocks, first.id, "before");
          lastId = inserted[inserted.length - 1]?.id;
          ok = true;
          return;
        }
        if (!editor.getBlock(edit.blockId)) return;
        const inserted = editor.insertBlocks(blocks, edit.blockId, "after");
        lastId = inserted[inserted.length - 1]?.id;
        ok = true;
        return;
      }
      const block = edit.blockId ? editor.getBlock(edit.blockId) : null;
      if (!block) return;
      if (edit.kind === "delete") {
        editor.removeBlocks([block.id]);
        ok = true;
        return;
      }
      // Plain new text keeps the block what it is (a to-do stays a to-do, with its children).
      const schema = editor.schema.blockSchema[block.type];
      if (isSingleParagraph(blocks) && schema?.content === "inline") {
        editor.updateBlock(block.id, { content: blocks[0]!.content });
        lastId = block.id;
      } else {
        const { insertedBlocks } = editor.replaceBlocks([block.id], blocks);
        lastId = insertedBlocks[insertedBlocks.length - 1]?.id;
      }
      ok = true;
    });
  } finally {
    if (boundary) undoBoundary(editor);
  }
  if (lastId && boundary) focusEnd(editor, lastId);
  return ok;
}

/**
 * An answer from the agent panel added to the end of the page ("Add to page"), as one undo
 * step. Trailing empty lines are filled rather than left above it. Returns the new blocks' ids.
 */
export function appendMarkdown(editor: any, markdown: string): string[] {
  const view = liveView(editor);
  if (!view || !editor.isEditable) return [];
  const blocks = markdownToBlocks(markdown);
  if (!blocks.length) return [];
  const doc: any[] = editor.document ?? [];
  if (!doc.length) return [];
  // The first of the empty lines the page ends with (there is usually one, and one more if the
  // person's caret was on a fresh line) takes the answer, so it doesn't land after a gap.
  let end = doc.length;
  while (end > 0 && isBlankParagraph(doc[end - 1])) end--;
  const blank = doc[end];
  const last = doc[doc.length - 1];
  let ids: string[] = [];
  undoBoundary(editor);
  try {
    editor.transact(() => {
      const inserted: any[] = blank
        ? editor.replaceBlocks([blank.id], blocks).insertedBlocks
        : editor.insertBlocks(blocks, last.id, "after");
      ids = inserted.map((b) => b.id);
    });
  } finally {
    undoBoundary(editor);
  }
  return ids;
}
