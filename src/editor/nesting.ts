import type { EditorView } from "@tiptap/pm/view";
import { tabIndentBlocked, tabOutdentBlocked } from "./blocks/tabs-state";
import { liveView } from "./live-view";

/**
 * Nesting helpers shared by the keyboard shortcuts, the block handle menu and the right-click
 * menu. BlockNote only binds Tab / Shift+Tab, and a table swallows both to walk between cells,
 * so tables, and anything else a Tab can't reach, had no way to be nested.
 */

/** True when the caret (or cell selection) is in the first cell of a table's first row. */
export function inFirstTableCell(view: EditorView): boolean {
  const { $from } = view.state.selection;
  let rowDepth = -1;
  for (let depth = $from.depth; depth > 0; depth--) {
    const name = $from.node(depth).type.name;
    if (name === "tableRow") rowDepth = depth;
    else if (name === "table")
      return rowDepth > 0 && $from.index(depth) === 0 && $from.index(rowDepth) === 0;
  }
  return false;
}

/** Nest the selected blocks under the block above them, or lift them out of their parent. */
export function indentSelection(editor: any, direction: "in" | "out"): boolean {
  const view = liveView(editor);
  if (view && (direction === "in" ? tabIndentBlocked : tabOutdentBlocked)(view.state)) return false;
  try {
    if (direction === "in") {
      if (!editor.canNestBlock()) return false;
      editor.nestBlock();
    } else {
      if (!editor.canUnnestBlock()) return false;
      editor.unnestBlock();
    }
    return true;
  } catch {
    return false;
  }
}

/** Select exactly the given blocks and nest / lift them, for menus that act on blocks rather than the caret. */
export function indentBlocks(editor: any, blockIds: string[], direction: "in" | "out"): boolean {
  const first = blockIds[0];
  const last = blockIds[blockIds.length - 1];
  if (!first || !last) return false;
  try {
    editor.setSelection(first, last);
  } catch {
    try {
      editor.setTextCursorPosition(first, "end");
    } catch {
      return false;
    }
  }
  return indentSelection(editor, direction);
}

export const indentBlock = (editor: any, blockId: string, direction: "in" | "out") =>
  indentBlocks(editor, [blockId], direction);

export function canIndentBlock(editor: any, blockId: string, direction: "in" | "out"): boolean {
  const block = editor.getBlock(blockId);
  if (!block) return false;
  if (direction === "in") {
    const prev = editor.getPrevBlock(block);
    return !!prev && prev.type !== "tabs";
  }
  const parent = editor.getParentBlock(block);
  return !!parent && parent.type !== "tab";
}
