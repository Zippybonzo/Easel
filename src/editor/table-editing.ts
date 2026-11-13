import { createBlockNoteExtension } from "@blocknote/core";
import type { ResolvedPos } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import { CellSelection, TableMap, addRowAfter, goToNextCell } from "@tiptap/pm/tables";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

/**
 * Editing behaviour for simple tables that BlockNote leaves out:
 *
 * - the cell holding the caret is marked, so it can be ringed like a spreadsheet's active cell;
 * - a cell selection knows its outer edges, so the range gets one outline instead of a tint
 *   with no border;
 * - Tab from the last cell adds a row, which is how a table gets filled in from the keyboard.
 */

export type CellMark = { from: number; to: number; className: string };

const isCell = (role: unknown) => role === "cell" || role === "header_cell";

/** Depths of the innermost cell around a position and of its table, or null outside a table. */
function cellAround($pos: ResolvedPos): { cell: number; table: number } | null {
  let cell = -1;
  for (let depth = $pos.depth; depth > 0; depth--) {
    const role = $pos.node(depth).type.spec.tableRole;
    if (cell < 0 && isCell(role)) cell = depth;
    else if (cell >= 0 && role === "table") return { cell, table: depth };
  }
  return null;
}

/** The classes to put on table cells for the current selection. */
export function cellMarks(state: EditorState): CellMark[] {
  const { selection } = state;

  if (selection instanceof CellSelection) {
    const table = selection.$anchorCell.node(-1);
    const start = selection.$anchorCell.start(-1);
    const map = TableMap.get(table);
    const range = map.rectBetween(
      selection.$anchorCell.pos - start,
      selection.$headCell.pos - start,
    );
    const marks: CellMark[] = [];
    selection.forEachCell((node, pos) => {
      const rect = map.findCell(pos - start);
      const edges = [
        rect.top === range.top ? "easel-cell-edge-top" : "",
        rect.right === range.right ? "easel-cell-edge-right" : "",
        rect.bottom === range.bottom ? "easel-cell-edge-bottom" : "",
        rect.left === range.left ? "easel-cell-edge-left" : "",
      ].filter(Boolean);
      if (edges.length)
        marks.push({ from: pos, to: pos + node.nodeSize, className: edges.join(" ") });
    });
    return marks;
  }

  const { $from, $to } = selection;
  if (!$from.sameParent($to)) return [];
  const around = cellAround($from);
  if (!around) return [];
  return [
    {
      from: $from.before(around.cell),
      to: $from.after(around.cell),
      className: "easel-cell-active",
    },
  ];
}

/** True when the caret sits in the bottom-right cell of its table. */
export function inLastTableCell(state: EditorState): boolean {
  const { selection } = state;
  if (!selection.empty || selection instanceof CellSelection) return false;
  const around = cellAround(selection.$from);
  if (!around) return false;
  const map = TableMap.get(selection.$from.node(around.table));
  const rect = map.findCell(
    selection.$from.before(around.cell) - selection.$from.start(around.table),
  );
  return rect.bottom === map.height && rect.right === map.width;
}

/**
 * Tab from the last cell: adds a row below and moves into its first cell.
 * Returns false, doing nothing, anywhere else.
 */
export function addRowFromLastCell(view: EditorView): boolean {
  if (!view.editable || !inLastTableCell(view.state)) return false;
  if (!addRowAfter(view.state, view.dispatch)) return false;
  goToNextCell(1)(view.state, view.dispatch);
  return true;
}

const key = new PluginKey("easel-table-editing");

export function tableEditingExtension() {
  return createBlockNoteExtension({
    key: "easel-table-editing",
    plugins: [
      new Plugin({
        key,
        props: {
          decorations(state) {
            const marks = cellMarks(state);
            if (!marks.length) return null;
            return DecorationSet.create(
              state.doc,
              marks.map((m) => Decoration.node(m.from, m.to, { class: m.className })),
            );
          },
        },
      }),
    ],
  });
}
