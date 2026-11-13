import { easelSchemaWithColumns } from "@/editor/schema";
import { addRowFromLastCell, cellMarks, inLastTableCell } from "@/editor/table-editing";
import { BlockNoteEditor, blockToNode } from "@blocknote/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { CellSelection, tableEditing } from "@tiptap/pm/tables";
import type { EditorView } from "@tiptap/pm/view";
import { describe, expect, it } from "vitest";

const pmSchema = (BlockNoteEditor.create({ schema: easelSchemaWithColumns as any }) as any)
  .pmSchema;

const cell = (text: string, props: Record<string, unknown> = {}) => ({
  type: "tableCell",
  content: text ? [{ type: "text", text, styles: {} }] : [],
  props: {
    colspan: 1,
    rowspan: 1,
    backgroundColor: "default",
    textColor: "default",
    textAlignment: "left",
    ...props,
  },
});

/** A document holding one table (header row first) followed by a paragraph. */
function docWith(rows: ReturnType<typeof cell>[][]): PMNode {
  const table = {
    id: "table",
    type: "table",
    props: { textColor: "default" },
    content: {
      type: "tableContent",
      columnWidths: rows[0]?.map(() => undefined) ?? [],
      headerRows: 1,
      rows: rows.map((cells) => ({ cells })),
    },
    children: [],
  };
  const after = { id: "after", type: "paragraph", props: {}, content: [], children: [] };
  return pmSchema.nodes.doc.create(
    null,
    pmSchema.nodes.blockGroup.create(
      null,
      [table, after].map((block) => blockToNode(block as any, pmSchema)),
    ),
  );
}

const grid = (rows: number, cols: number) =>
  Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => cell(`${r}${c}`)));

/** Positions just before each cell node, in reading order. */
function cellPositions(doc: PMNode): number[] {
  const out: number[] = [];
  doc.descendants((node, pos) => {
    const role = node.type.spec.tableRole;
    if (role === "cell" || role === "header_cell") out.push(pos);
  });
  return out;
}

const stateAt = (doc: PMNode, selection: (doc: PMNode) => EditorState["selection"]) =>
  EditorState.create({ doc, selection: selection(doc), plugins: [tableEditing()] });

const caretIn = (doc: PMNode, index: number) =>
  stateAt(doc, (d) => TextSelection.create(d, (cellPositions(d)[index] ?? 0) + 2));

const rangeOver = (doc: PMNode, from: number, to: number) =>
  stateAt(doc, (d) => {
    const cells = cellPositions(d);
    return CellSelection.create(d, cells[from] ?? 0, cells[to] ?? 0);
  });

const classesByCell = (state: EditorState) => {
  const cells = cellPositions(state.doc);
  const out: Record<number, string[]> = {};
  for (const mark of cellMarks(state)) out[cells.indexOf(mark.from)] = mark.className.split(" ");
  return out;
};

describe("the active cell", () => {
  it("marks the whole cell that holds the caret", () => {
    const doc = docWith(grid(2, 2));
    const state = caretIn(doc, 3);
    const [mark, ...rest] = cellMarks(state);
    expect(rest).toEqual([]);
    expect(mark?.className).toBe("easel-cell-active");
    expect(mark?.from).toBe(cellPositions(doc)[3]);
    expect(state.doc.nodeAt(mark?.from ?? 0)?.nodeSize).toBe((mark?.to ?? 0) - (mark?.from ?? 0));
  });

  it("marks nothing when the caret is outside a table", () => {
    const doc = docWith(grid(2, 2));
    const state = stateAt(doc, (d) => TextSelection.atEnd(d));
    expect(cellMarks(state)).toEqual([]);
  });
});

describe("a range of selected cells", () => {
  it("outlines only the outer edge of the range", () => {
    // 3x3, selecting the top-left 2x2: cells 0, 1, 3, 4.
    const edges = classesByCell(rangeOver(docWith(grid(3, 3)), 0, 4));
    expect(Object.keys(edges).map(Number).sort()).toEqual([0, 1, 3, 4]);
    expect(edges[0]?.sort()).toEqual(["easel-cell-edge-left", "easel-cell-edge-top"]);
    expect(edges[1]?.sort()).toEqual(["easel-cell-edge-right", "easel-cell-edge-top"]);
    expect(edges[3]?.sort()).toEqual(["easel-cell-edge-bottom", "easel-cell-edge-left"]);
    expect(edges[4]?.sort()).toEqual(["easel-cell-edge-bottom", "easel-cell-edge-right"]);
  });

  it("gives a cell inside the range no edge at all", () => {
    const edges = classesByCell(rangeOver(docWith(grid(3, 3)), 0, 8));
    expect(edges[4]).toBeUndefined();
    expect(Object.keys(edges)).toHaveLength(8);
  });

  it("puts all four edges on a single selected cell", () => {
    const edges = classesByCell(rangeOver(docWith(grid(2, 2)), 2, 2));
    expect(edges[2]).toHaveLength(4);
  });

  it("is the same whichever corner the drag started from", () => {
    const doc = docWith(grid(3, 3));
    expect(classesByCell(rangeOver(doc, 4, 0))).toEqual(classesByCell(rangeOver(doc, 0, 4)));
  });
});

describe("Tab from the last cell", () => {
  const viewOf = (initial: EditorState) => {
    const view = {
      editable: true,
      state: initial,
      dispatch(tr: any) {
        view.state = view.state.apply(tr);
      },
    };
    return view as unknown as EditorView & { state: EditorState };
  };
  const rowsOf = (state: EditorState) => {
    let rows = 0;
    state.doc.descendants((node) => {
      if (node.type.spec.tableRole === "row") rows++;
    });
    return rows;
  };

  it("is only the bottom-right cell", () => {
    const doc = docWith(grid(2, 3));
    expect([0, 1, 2, 3, 4, 5].map((i) => inLastTableCell(caretIn(doc, i)))).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  it("adds a row and moves the caret into its first cell", () => {
    const view = viewOf(caretIn(docWith(grid(2, 2)), 3));
    expect(addRowFromLastCell(view)).toBe(true);
    expect(rowsOf(view.state)).toBe(3);
    const cells = cellPositions(view.state.doc);
    expect(cells).toHaveLength(6);
    const [mark] = cellMarks(view.state);
    expect(mark?.from).toBe(cells[4]);
  });

  it("adds ordinary cells, not header cells, under a table that is only a header row", () => {
    const view = viewOf(caretIn(docWith(grid(1, 2)), 1));
    expect(addRowFromLastCell(view)).toBe(true);
    const roles: string[] = [];
    view.state.doc.descendants((node) => {
      const role = node.type.spec.tableRole;
      if (role === "cell" || role === "header_cell") roles.push(role);
    });
    expect(roles).toEqual(["header_cell", "header_cell", "cell", "cell"]);
  });

  it("leaves Tab alone everywhere else", () => {
    const doc = docWith(grid(2, 2));
    for (const state of [caretIn(doc, 0), rangeOver(doc, 3, 3)]) {
      const view = viewOf(state);
      expect(addRowFromLastCell(view)).toBe(false);
      expect(rowsOf(view.state)).toBe(2);
    }
  });

  it("does nothing in a read-only editor", () => {
    const view = viewOf(caretIn(docWith(grid(2, 2)), 3));
    (view as any).editable = false;
    expect(addRowFromLastCell(view)).toBe(false);
    expect(rowsOf(view.state)).toBe(2);
  });
});
