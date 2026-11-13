"use client";

import { cn } from "@/lib/cn";
import type { NotionColor } from "@/lib/colors";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  GripVertical,
  Palette,
  PanelLeft,
  PanelTop,
  Plus,
  SplitSquareVertical,
  SquareSlash,
  Trash2,
} from "@/ui/icons";
import { getColspan, getRowspan, isTableCell } from "@blocknote/core";
import {
  ExtendButton,
  type ExtendButtonProps,
  TableCellButton,
  type TableCellButtonProps,
  type TableCellMenuProps,
  type TableHandleMenuProps,
  type TableHandleProps,
  TableHandlesController,
  useBlockNoteEditor,
  useComponentsContext,
} from "@blocknote/react";
import type { Node as PMNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { type ReactNode, useState } from "react";
import { createPortal } from "react-dom";
import { ColorRows } from "./color-menu";
import { HandleSubMenu } from "./handle-submenu";
import { type ColorChoice, rememberColor } from "./last-colors";

/**
 * The controls around a simple table: row and column grips, the per-cell button, their menus
 * and the bars that add a row or column.
 *
 * BlockNote's defaults are a 24px drag glyph laid over the cell text, a 12px arrow, and menus
 * of unstyled text rows. These keep its positioning and drag logic and replace what is drawn:
 * grips that straddle the table's edge, and menus that match the block handle menu.
 */

type CellRef = { row: number; col: number };

const icon = (Icon: typeof Plus) => <Icon size={15} />;

/** Document positions of cells given by row and child index, last first so edits don't shift them. */
function cellNodes(doc: PMNode, blockId: string, cells: CellRef[]) {
  let table: PMNode | null = null;
  let tablePos = -1;
  doc.descendants((node, pos) => {
    if (table) return false;
    if (node.type.name !== "blockContainer" || node.attrs.id !== blockId) return true;
    if (node.firstChild?.type.name === "table") {
      table = node.firstChild;
      tablePos = pos + 1;
    }
    return false;
  });
  const found: { pos: number; node: PMNode }[] = [];
  if (!table) return found;
  const tableNode = table as PMNode;
  for (const { row, col } of cells) {
    if (row >= tableNode.childCount) continue;
    const rowNode = tableNode.child(row);
    if (col >= rowNode.childCount) continue;
    let pos = tablePos + 1;
    for (let i = 0; i < row; i++) pos += tableNode.child(i).nodeSize;
    pos += 1;
    for (let i = 0; i < col; i++) pos += rowNode.child(i).nodeSize;
    found.push({ pos, node: rowNode.child(col) });
  }
  return found.sort((a, b) => b.pos - a.pos);
}

/**
 * Recolours cells in place. BlockNote's own menus rewrite the whole table block for this, which
 * throws the caret out of the table and, with other people editing, replaces their cells too.
 */
function colorCells(editor: any, blockId: string, cells: CellRef[], choice: ColorChoice) {
  rememberColor(choice);
  const attr = choice.kind === "text" ? "textColor" : "backgroundColor";
  editor.transact((tr: any) => {
    for (const { pos, node } of cellNodes(tr.doc, blockId, cells))
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, [attr]: choice.color });
  });
}

function clearCells(editor: any, blockId: string, cells: CellRef[]) {
  editor.transact((tr: any) => {
    const paragraph = tr.doc.type.schema.nodes.tableParagraph;
    for (const { pos, node } of cellNodes(tr.doc, blockId, cells))
      if (node.textContent || node.childCount > 1 || node.firstChild?.childCount)
        tr.replaceWith(pos + 1, pos + node.nodeSize - 1, paragraph.create());
  });
}

/**
 * Puts the caret in a cell. BlockNote's row and column commands leave a cell selected, which
 * pops the formatting toolbar open over the table; a caret in the new row or column is what
 * the next keystroke wants anyway.
 */
function caretInCell(editor: any, blockId: string, cell: CellRef) {
  editor.transact((tr: any) => {
    const [found] = cellNodes(tr.doc, blockId, [cell]);
    if (found) tr.setSelection(TextSelection.create(tr.doc, found.pos + 2));
  });
}

/**
 * Keeps the caret usable after a table menu closes. As the menu animates out its item slides
 * from under the pointer, Radix answers that by focusing the closing menu, and the menu then
 * unmounts, leaving focus on the page body: after "Insert below" the next keystroke went
 * nowhere. Anything of a table control that takes focus while its menu is closed, other than
 * by keyboard, passes it on to the editor. Focus events bubble here from the menu as well,
 * because the menu is this component's child in React even though it is portalled elsewhere.
 */
function FocusReturn({ children }: { children: ReactNode }) {
  const editor = useBlockNoteEditor<any, any, any>();
  return (
    <span
      style={{ display: "contents" }}
      onFocus={(event) => {
        const target = event.target as HTMLElement;
        // Only the grip and the menu itself: a submenu's trigger is "closed" while it has focus.
        const closed = 'button[data-state="closed"], [role="menu"][data-state="closed"]';
        if (!target.matches?.(closed) || target.matches(":focus-visible")) return;
        editor.focus();
      }}
    >
      {children}
    </span>
  );
}

function sharedColor(cells: any[], kind: "textColor" | "backgroundColor"): NotionColor {
  const colors = cells.map((cell) => (isTableCell(cell) ? cell.props[kind] : "default"));
  return colors.length && colors.every((c) => c === colors[0])
    ? ((colors[0] as NotionColor) ?? "default")
    : "default";
}

function CellColorMenu({
  blockId,
  cells,
  targets,
}: { blockId: string; cells: any[]; targets: CellRef[] }) {
  const editor = useBlockNoteEditor<any, any, any>();
  return (
    <HandleSubMenu label="Color" icon={icon(Palette)} className="min-w-[220px] easel-color-menu">
      <ColorRows
        current={{
          text: sharedColor(cells, "textColor"),
          background: sharedColor(cells, "backgroundColor"),
        }}
        onPick={(choice) => colorCells(editor, blockId, targets, choice)}
      />
    </HandleSubMenu>
  );
}

function TableHandleMenu(props: TableHandleMenuProps<any, any>) {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const { block, index, orientation } = props;
  const tableHandles = editor.tableHandles;
  if (!tableHandles || !block) return null;

  const isRow = orientation === "row";
  const cells = isRow
    ? tableHandles.getCellsAtRowHandle(block as any, index)
    : tableHandles.getCellsAtColumnHandle(block as any, index);
  const targets = cells.map(({ row, col }: CellRef) => ({ row, col }));
  const content = block.content as any;
  const isHeader = Boolean(isRow ? content.headerRows : content.headerCols);
  const count = isRow ? content.rows.length : (content.rows[0]?.cells.length ?? 0);

  const add = (side: "above" | "below" | "left" | "right") => {
    tableHandles.addRowOrColumn(
      index,
      (isRow ? { orientation: "row", side } : { orientation: "column", side }) as any,
    );
    const at = side === "above" || side === "left" ? index : index + 1;
    caretInCell(editor, block.id, isRow ? { row: at, col: 0 } : { row: 0, col: at });
  };

  const remove = () => {
    tableHandles.removeRowOrColumn(index, orientation);
    const at = Math.max(0, Math.min(index, count - 2));
    caretInCell(editor, block.id, isRow ? { row: at, col: 0 } : { row: 0, col: at });
  };

  const toggleHeader = () => {
    const current = editor.getBlock(block.id) as any;
    if (!current) return;
    editor.updateBlock(current, {
      ...current,
      content: {
        ...current.content,
        [isRow ? "headerRows" : "headerCols"]: isHeader ? undefined : 1,
      },
    });
  };

  const Item = Components.Generic.Menu.Item;
  return (
    <Components.Generic.Menu.Dropdown className="bn-menu-dropdown bn-table-handle-menu">
      <Item
        className="bn-menu-item"
        icon={icon(isRow ? ArrowUp : ArrowLeft)}
        onClick={() => add(isRow ? "above" : "left")}
      >
        {isRow ? "Insert above" : "Insert left"}
      </Item>
      <Item
        className="bn-menu-item"
        icon={icon(isRow ? ArrowDown : ArrowRight)}
        onClick={() => add(isRow ? "below" : "right")}
      >
        {isRow ? "Insert below" : "Insert right"}
      </Item>
      <Components.Generic.Menu.Divider className="bn-menu-divider" />
      {index === 0 && editor.settings.tables.headers ? (
        <Item
          className="bn-menu-item"
          icon={icon(isRow ? PanelTop : PanelLeft)}
          checked={isHeader}
          onClick={toggleHeader}
        >
          {isRow ? "Header row" : "Header column"}
        </Item>
      ) : null}
      <CellColorMenu blockId={block.id} cells={cells.map((c: any) => c.cell)} targets={targets} />
      <Item
        className="bn-menu-item"
        icon={icon(SquareSlash)}
        onClick={() => clearCells(editor, block.id, targets)}
      >
        Clear contents
      </Item>
      {count > 1 ? (
        <>
          <Components.Generic.Menu.Divider className="bn-menu-divider" />
          <Item className="bn-menu-item easel-menu-danger" icon={icon(Trash2)} onClick={remove}>
            {isRow ? "Delete row" : "Delete column"}
          </Item>
        </>
      ) : null}
    </Components.Generic.Menu.Dropdown>
  );
}

function TableHandle(props: TableHandleProps<any, any>) {
  const Components = useComponentsContext()!;
  const [dragging, setDragging] = useState(false);
  const { block, editor, index, orientation } = props;
  const isRow = orientation === "row";

  const tableHandles = editor.tableHandles;
  const draggable =
    !!tableHandles &&
    block?.type === "table" &&
    (isRow
      ? tableHandles
          .getCellsAtRowHandle(block as any, index)
          .every(({ cell }: any) => getRowspan(cell) === 1)
      : tableHandles
          .getCellsAtColumnHandle(block as any, index)
          .every(({ cell }: any) => getColspan(cell) === 1));

  return (
    <FocusReturn>
      <Components.Generic.Menu.Root
        onOpenChange={(open: boolean) => {
          if (open) {
            props.freezeHandles();
            props.hideOtherSide();
          } else {
            props.unfreezeHandles();
            props.showOtherSide();
            editor.focus();
          }
        }}
        position={isRow ? "right" : "bottom"}
      >
        <Components.Generic.Menu.Trigger>
          <Components.TableHandle.Root
            className={cn(
              "bn-table-handle easel-table-handle",
              isRow ? "easel-table-handle-row" : "easel-table-handle-column",
              dragging && "bn-table-handle-dragging",
              !draggable && "bn-table-handle-not-draggable",
            )}
            label={isRow ? "Row options" : "Column options"}
            draggable={draggable}
            onDragStart={(e) => {
              setDragging(true);
              props.dragStart(e as any);
            }}
            onDragEnd={() => {
              props.dragEnd();
              setDragging(false);
            }}
          >
            <GripVertical size={12} data-test="tableHandle" />
          </Components.TableHandle.Root>
        </Components.Generic.Menu.Trigger>
        {/* The menu reaches past the table, so it is portalled out of the table's clip. */}
        {createPortal(
          <TableHandleMenu orientation={orientation} block={block as any} index={index} />,
          props.menuContainer,
        )}
      </Components.Generic.Menu.Root>
    </FocusReturn>
  );
}

function TableCellMenu(props: TableCellMenuProps<any, any>) {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const { block, rowIndex, colIndex } = props;
  const cell = (block.content as any).rows[rowIndex]?.cells?.[colIndex];
  if (!cell) return null;
  const target = [{ row: rowIndex, col: colIndex }];
  const merged = isTableCell(cell) && (getRowspan(cell) > 1 || getColspan(cell) > 1);

  return (
    <Components.Generic.Menu.Dropdown className="bn-menu-dropdown bn-table-handle-menu">
      <CellColorMenu blockId={block.id} cells={[cell]} targets={target} />
      {merged && editor.settings.tables.splitCells ? (
        <Components.Generic.Menu.Item
          className="bn-menu-item"
          icon={icon(SplitSquareVertical)}
          onClick={() => editor.tableHandles?.splitCell({ row: rowIndex, col: colIndex })}
        >
          Split cell
        </Components.Generic.Menu.Item>
      ) : null}
      <Components.Generic.Menu.Item
        className="bn-menu-item"
        icon={icon(SquareSlash)}
        onClick={() => clearCells(editor, block.id, target)}
      >
        Clear contents
      </Components.Generic.Menu.Item>
    </Components.Generic.Menu.Dropdown>
  );
}

function CellButton(props: TableCellButtonProps<any, any>) {
  return (
    <FocusReturn>
      <TableCellButton {...props} tableCellMenu={TableCellMenu}>
        <ChevronDown size={10} data-test="tableCellHandle" />
      </TableCellButton>
    </FocusReturn>
  );
}

function AddButton(props: ExtendButtonProps<any, any> & { children?: ReactNode }) {
  return (
    <ExtendButton {...props}>
      <Plus size={14} data-test="extendButton" />
    </ExtendButton>
  );
}

export function TableControls() {
  return (
    <TableHandlesController
      tableHandle={TableHandle}
      tableCellHandle={CellButton}
      extendButton={AddButton}
    />
  );
}
