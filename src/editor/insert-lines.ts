import { blockToNode } from "@blocknote/core";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { type Selection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { yUndoPluginKey } from "y-prosemirror";
import { liveView } from "./live-view";
import {
  type LineBlock,
  lineToPartialBlock,
  looksLikeMarkdown,
  plainLinesToBlocks,
} from "./paste-lines";

/**
 * Ends the current undo step, so the next change is undone on its own: one ⌘Z removes a
 * paste rather than the paste and whatever was typed just before it.
 */
export function undoBoundary(editor: any) {
  const view = liveView(editor);
  if (!view) return;
  try {
    yUndoPluginKey.getState(view.state)?.undoManager?.stopCapturing();
  } catch {}
}

const CONTAINER = "blockContainer";
const LIST_ITEMS = new Set(["bulletListItem", "numberedListItem", "checkListItem"]);

/** A caret (or text selection) inside an ordinary text block that lines can be pasted into. */
function linesFit(selection: Selection): boolean {
  if (!(selection instanceof TextSelection)) return false;
  for (const $pos of [selection.$from, selection.$to]) {
    const parent = $pos.parent;
    if (!parent.isTextblock || parent.type.spec.code) return false;
    if ($pos.depth < 2 || $pos.node($pos.depth - 1).type.name !== CONTAINER) return false;
  }
  return true;
}

/** The content node (paragraph, list item, ...) for a line, in the style of `base` when it's the same type. */
function contentNode(block: LineBlock, schema: any, base?: PMNode): PMNode {
  const node = blockToNode(lineToPartialBlock(block) as any, schema).firstChild!;
  if (!base || base.type !== node.type) return node;
  const attrs: Record<string, unknown> = { ...base.attrs };
  for (const key of ["checked", "start"]) if (key in node.attrs) attrs[key] = node.attrs[key];
  return node.type.create(attrs, node.content);
}

/**
 * Pastes lines at the selection, in one transaction step so one undo takes it back. The first
 * line goes in at the caret (or, in an empty block, turns it into that line's kind of block),
 * the rest follow as blocks of their own, and what came after the caret ends the last line, as
 * in any paste. The first line starts a block of its own instead when the text began with a
 * line break, when it's marked as another kind of block than the current one, or at the end of
 * a list item: items are separate entries, so "Call Sam" never glues onto "Send invoice". If
 * the text ended with a line break, what followed the caret keeps a block of its own.
 * The current block keeps its id and its nested blocks, with whichever part holds its text.
 * Returns false, changing nothing, when the selection isn't in text.
 */
export function insertLineBlocks(
  tr: Transaction,
  blocks: LineBlock[],
  options: { leadingBreak?: boolean; trailingBreak?: boolean } = {},
): boolean {
  const first = blocks[0];
  if (!first || !linesFit(tr.selection)) return false;
  if (!tr.selection.empty) tr.deleteSelection();
  const { $from } = tr.selection;
  const content = $from.parent;
  const depth = $from.depth;
  if (!linesFit(tr.selection) || depth < 2) {
    // Deleting the selection left the caret somewhere unexpected: keep the text all the same.
    tr.insertText(blocks.map((block) => block.text).join(" "));
    return true;
  }
  const schema = tr.doc.type.schema;
  const container = $from.node(depth - 1);
  const containerPos = $from.before(depth - 1);
  const before = content.content.cut(0, $from.parentOffset);
  const after = content.content.cut($from.parentOffset);
  const nested = container.childCount > 1 ? container.lastChild : null;

  const emptyCurrent = content.content.size === 0;
  const sameKind =
    first.type === content.type.name &&
    (first.type !== "checkListItem" || !!content.attrs.checked === !!first.checked);
  const endOfItem = LIST_ITEMS.has(content.type.name) && !after.size;
  const merge =
    emptyCurrent || (!options.leadingBreak && !endOfItem && (!first.marked || sameKind));
  const rest = merge ? blocks.slice(1) : blocks;

  const heads: PMNode[] = [];
  if (merge) {
    const line = contentNode(first, schema);
    heads.push(
      emptyCurrent && first.marked
        ? contentNode(first, schema, content)
        : content.copy(before.append(line.content)),
    );
  } else if (before.size) heads.push(content.copy(before));
  for (const block of rest) heads.push(contentNode(block, schema, content));

  const caretIndex = heads.length - 1;
  const caretOffset = heads[caretIndex]!.content.size;
  let afterIndex = caretIndex;
  if (after.size) {
    if (options.trailingBreak) {
      heads.push(content.copy(after));
      afterIndex = heads.length - 1;
    } else {
      const last = heads[caretIndex]!;
      heads[caretIndex] = last.copy(last.content.append(after));
    }
  }
  // The block keeps its id where its own text went: before the caret, or after it when the
  // caret was at its start.
  const original = before.size === 0 && after.size > 0 ? afterIndex : 0;

  const containers = heads.map((head, index) => {
    const children = index === original && nested ? [head, nested] : [head];
    if (index === original) return container.type.create(container.attrs, children);
    const fresh = blockToNode({ type: "paragraph" } as any, schema);
    return container.type.create(fresh.attrs, children);
  });
  tr.replaceWith(containerPos, containerPos + container.nodeSize, Fragment.from(containers));
  let pos = containerPos;
  for (let index = 0; index < caretIndex; index++) pos += containers[index]!.nodeSize;
  tr.setSelection(TextSelection.create(tr.doc, pos + 2 + caretOffset));
  tr.scrollIntoView();
  return true;
}

/** Pastes multi-line plain text as blocks. False when the caret isn't somewhere it can. */
export function pasteLines(editor: any, text: string): boolean {
  const view = liveView(editor);
  if (!view || !linesFit(view.state.selection)) return false;
  const blocks = plainLinesToBlocks(text, view.state.selection.$from.parent.type.name);
  if (!blocks.length) return false;
  undoBoundary(editor);
  const normal = text.replace(/\r\n?/g, "\n");
  const done = editor.transact((tr: Transaction) =>
    insertLineBlocks(tr, blocks, {
      leadingBreak: /^[ \t]*\n/.test(normal),
      trailingBreak: /\n[ \t]*$/.test(normal),
    }),
  );
  undoBoundary(editor);
  return done;
}

/**
 * Puts text at the top of the body (what was pasted into the title after its first line):
 * into the first block when it's an empty paragraph, otherwise above it. The caret ends after
 * it, ready to keep writing.
 */
export async function pasteAtTop(editor: any, text: string): Promise<void> {
  const blocks: any[] = looksLikeMarkdown(text)
    ? await editor.tryParseMarkdownToBlocks(text)
    : plainLinesToBlocks(text).map(lineToPartialBlock);
  if (!blocks.length || !liveView(editor)) return;
  undoBoundary(editor);
  editor.transact((tr: Transaction) => {
    const first = editor.document[0];
    if (!first) return;
    const empty =
      first.type === "paragraph" &&
      Array.isArray(first.content) &&
      first.content.length === 0 &&
      !first.children?.length;
    const inserted = empty
      ? editor.replaceBlocks([first.id], blocks).insertedBlocks
      : editor.insertBlocks(blocks, first.id, "before");
    const last = inserted[inserted.length - 1];
    if (last) editor.setTextCursorPosition(last.id, "end");
    tr.scrollIntoView();
  });
  undoBoundary(editor);
  editor.focus();
}
