"use client";

import { cn } from "@/lib/cn";
import { chipVar } from "@/lib/colors";
import { inlineToPlain, plainToInline } from "@/lib/rich-text";
import { Avatar } from "@/ui/avatar";
import { Chip } from "@/ui/chip";
import { ChevronRight, GripVertical, Lock, Maximize2, Plus } from "@/ui/icons";
import { Checkbox } from "@/ui/inputs";
import { PageIcon } from "@/ui/page-icon";
import { Tooltip } from "@/ui/tooltip";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type CSSProperties, memo, useLayoutEffect, useRef } from "react";
import { useCellAi, useRowArrival } from "../../ai-activity";
import type { RowColors } from "../../color-rules";
import { formatDateValue } from "../../properties/date";
import { formatNumber } from "../../properties/number";
import { QuickAddField, type QuickAddHandle } from "../../quick-add/field";
import type { PropertyDTO, RowDTO } from "../../types";
import { PropertyCell, PropertyCellBody, safeHref } from "../../ui/cells";
import { type DatabaseMember, useDatabase } from "../../ui/context";
import { RowContextMenu } from "../../ui/row-context-menu";
import type { RowAction } from "../../ui/row-operations";
import { SuggestedCell } from "../../ui/suggestions";
import {
  activateCell,
  focusWithin,
  inPopper,
  isTextField,
  openContextMenu,
  placeCaretAt,
  setFieldValue,
} from "./dom";
import { ADD_COLUMN_WIDTH, GUTTER_WIDTH } from "./layout";
import type { SubMeta } from "./sub-items";
import type { ColumnWindow } from "./virtual";

export type ColumnLayout = {
  properties: PropertyDTO[];
  widths: number[];
  lefts: number[];
  frozen: number;
  win: ColumnWindow;
  wrap: boolean[];
  rowHeight: number;
  measured: boolean;
  lines: boolean;
  icons: boolean;
  /** Unique per table on the page, for the active cell's `aria-activedescendant`. */
  idPrefix: string;
};

export const cellDomId = (prefix: string, rowId: string, colId: string) =>
  `${prefix}-${rowId}-${colId}`;

export type GridHandlers = {
  commit: (rowId: string, propertyId: string, value: unknown) => void;
  /** Several values of one row at once (a quick-add title and what it named). */
  commitValues?: (rowId: string, values: Record<string, unknown>) => void;
  /** Whether this row's title is being typed for the first time, so quick add reads it. */
  quickAdd?: (rowId: string) => boolean;
  endEdit: () => void;
  toggleRow: (rowId: string, shift: boolean) => void;
  /** Opens or closes a row's sub-items. */
  toggleSub: (rowId: string) => void;
  addBelow?: (row: RowDTO, section: string) => void;
  openRow: (rowId: string) => void;
  /** Ids of the rows ticked in the gutter, read when a row's context menu opens. */
  selection: () => string[];
  /** Rows were duplicated or deleted from a context menu. */
  rowsChanged: (ids: string[], action: RowAction) => void;
  measure?: (rowId: string, node: HTMLElement | null) => void;
  /** Where the click that opened a title for editing landed, so the caret goes there. */
  takeCaretX?: () => number | null;
  /** Whether the row can move one place up (-1) or down (1) in the manual order. */
  canMove: (rowId: string, dir: -1 | 1) => boolean;
  moveRow: (rowId: string, dir: -1 | 1) => void;
  /** A row menu closed; focus goes back to the grid if nothing else took it. */
  menuClosed: () => void;
};

export type RowState = {
  activeCol: number;
  rangeC0: number;
  rangeC1: number;
  editingCol: number;
  editInitial: string | null;
};

export const EMPTY_ROW_STATE: RowState = {
  activeCol: -1,
  rangeC0: -1,
  rangeC1: -1,
  editingCol: -1,
  editInitial: null,
};

const INTERACTIVE = new Set(["checkbox", "button"]);
// Row controls show on hover, on focus inside the row, while their menu is open and always on touch.
const rowReveal =
  "opacity-0 transition-[opacity,color,background-color] group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100";
const tinted =
  "linear-gradient(var(--row-tint), var(--row-tint)), linear-gradient(var(--row-color, transparent), var(--row-color, transparent))";

export const stickyStyle = (left: number): CSSProperties => ({
  position: "sticky",
  left,
  backgroundImage: tinted,
});

export const gutterClass =
  "z-[6] shrink-0 bg-[var(--bg-primary)] [background-image:linear-gradient(var(--row-tint),var(--row-tint)),linear-gradient(var(--row-color,transparent),var(--row-color,transparent))] md:group-data-[hang]/table:mb-[-1px] md:group-data-[hang]/table:[background-image:none]";

// Phones have no hover, so the gutter of row controls folds away there (see useGutterWidth).
export const gutterStyle: CSSProperties = {
  position: "sticky",
  left: 0,
  width: `var(--table-gutter, ${GUTTER_WIDTH}px)`,
};

export const TableRow = memo(function TableRow({
  row,
  section,
  layout,
  state,
  selected,
  sortable,
  readOnly,
  handlers,
  colors,
  nest,
  toggleOnTitle,
}: {
  row: RowDTO;
  section: string;
  layout: ColumnLayout;
  state: RowState;
  selected: boolean;
  sortable: boolean;
  readOnly: boolean;
  handlers: GridHandlers;
  /** What the view's conditional colours make of this row. */
  colors?: RowColors | null;
  /** Where the row sits among sub-items, when the view nests them. */
  nest?: SubMeta;
  /** The nesting toggle sits beside the title text rather than at the cell's edge. */
  toggleOnTitle?: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: row.id,
    disabled: !sortable,
  });
  const { properties, widths, lefts, frozen, win } = layout;
  const { database } = useDatabase();
  // A row AI just wrote drops into place, one after another down the table.
  const arriving = useRowArrival(database.pageId, row.id);

  const cell = (i: number) => {
    const property = properties[i]!;
    return (
      <GridCell
        key={property.id}
        row={row}
        section={section}
        property={property}
        width={widths[i]!}
        left={i < frozen ? lefts[i] : undefined}
        lastFrozen={i === frozen - 1}
        wrap={layout.wrap[i]!}
        lines={layout.lines}
        icons={layout.icons}
        id={cellDomId(layout.idPrefix, row.id, property.id)}
        active={state.activeCol === i}
        inRange={i >= state.rangeC0 && i <= state.rangeC1}
        editing={state.editingCol === i}
        initial={state.editingCol === i ? state.editInitial : null}
        readOnly={readOnly}
        handlers={handlers}
        color={colors?.cells?.[property.id]}
        nest={property.type === "title" ? nest : undefined}
        toggleOnTitle={toggleOnTitle}
      />
    );
  };

  const cells = [];
  for (let i = 0; i < frozen; i++) cells.push(cell(i));
  if (win.before)
    cells.push(<div key="before" className="shrink-0" style={{ width: win.before }} />);
  for (let i = win.start; i < win.end; i++) cells.push(cell(i));
  if (win.after) cells.push(<div key="after" className="shrink-0" style={{ width: win.after }} />);

  return (
    <RowContextMenu
      rowId={row.id}
      native={state.editingCol >= 0}
      getSelection={handlers.selection}
      onChanged={handlers.rowsChanged}
      onClosed={handlers.menuClosed}
      reorder={
        sortable
          ? {
              canMove: (dir) => handlers.canMove(row.id, dir),
              move: (dir) => handlers.moveRow(row.id, dir),
            }
          : undefined
      }
    >
      <div
        ref={(node) => {
          setNodeRef(node);
          handlers.measure?.(row.id, node);
        }}
        data-row-id={row.id}
        data-ai-arrive={arriving !== null ? "" : undefined}
        className={cn(
          "group/row easel-row-in easel-row-hover relative flex items-stretch border-b border-[var(--border)] text-[14px]",
          selected
            ? "[--row-tint:var(--accent-bg)]"
            : "[--row-tint:transparent] hover:[--row-tint:var(--sidebar-hover)] data-[state=open]:[--row-tint:var(--sidebar-hover)]",
          isDragging && "opacity-40",
        )}
        style={{
          height: layout.measured ? undefined : layout.rowHeight,
          minHeight: layout.rowHeight,
          background:
            "linear-gradient(var(--row-tint), var(--row-tint)), linear-gradient(var(--row-color, transparent), var(--row-color, transparent))",
          ...(colors?.row ? ({ "--row-color": chipVar(colors.row) } as CSSProperties) : {}),
          transform: CSS.Transform.toString(transform),
          transition,
          ...(arriving !== null ? ({ "--ai-step": arriving } as Record<string, number>) : {}),
        }}
        role="row"
        aria-selected={selected || undefined}
      >
        <div
          className={cn(gutterClass, "flex items-center justify-end gap-0.5 pr-1")}
          style={gutterStyle}
          data-gutter
        >
          {handlers.addBelow && !readOnly ? (
            <Tooltip label="Add a row below">
              <button
                type="button"
                tabIndex={-1}
                className={cn(
                  rowReveal,
                  "flex h-6 w-5 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--bg-active)]",
                )}
                aria-label={`Add a row below ${row.title || "Untitled"}`}
                onClick={() => handlers.addBelow?.(row, section)}
              >
                <Plus size={14} />
              </button>
            </Tooltip>
          ) : null}
          {sortable ? (
            <Tooltip label="Drag to move" description="Click to open the menu">
              <button
                type="button"
                className={cn(
                  rowReveal,
                  "flex h-6 w-[18px] cursor-grab items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:cursor-grabbing",
                  isDragging && "opacity-100",
                )}
                aria-label={`Move or open the menu for ${row.title || "Untitled"}`}
                {...attributes}
                {...listeners}
                // The grid is one tab stop; the keyboard reaches this menu with Shift+F10.
                tabIndex={-1}
                // A click without a drag opens the row menu, which can also move the row.
                onClick={(e) => openContextMenu(e.currentTarget)}
              >
                <GripVertical size={14} />
              </button>
            </Tooltip>
          ) : null}
          <span
            className={cn(
              "flex h-6 w-5 items-center justify-center transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 group-data-[selecting]/table:opacity-100 [@media(pointer:coarse)]:opacity-100",
              selected ? "opacity-100" : "opacity-0",
            )}
            onClickCapture={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handlers.toggleRow(row.id, e.shiftKey);
            }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <Checkbox
              checked={selected}
              onCheckedChange={() => {}}
              // The grid is one tab stop; Shift+Space ticks the active row.
              tabIndex={-1}
              aria-label={`Select ${row.title || "Untitled"}`}
            />
          </span>
        </div>
        {cells}
        <div className="shrink-0" style={{ width: ADD_COLUMN_WIDTH }} />
      </div>
    </RowContextMenu>
  );
});

function GridCell({
  row,
  section,
  property,
  width,
  left,
  lastFrozen,
  wrap,
  lines,
  icons,
  id,
  active,
  inRange,
  editing,
  initial,
  readOnly,
  handlers,
  color,
  nest,
  toggleOnTitle,
}: {
  row: RowDTO;
  section: string;
  property: PropertyDTO;
  width: number;
  left?: number;
  lastFrozen: boolean;
  wrap: boolean;
  lines: boolean;
  icons: boolean;
  id: string;
  active: boolean;
  inRange: boolean;
  editing: boolean;
  initial: string | null;
  readOnly: boolean;
  handlers: GridHandlers;
  /** A conditional colour for this cell alone. */
  color?: string;
  nest?: SubMeta;
  toggleOnTitle?: boolean;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const quick = useRef<QuickAddHandle>(null);
  const isTitle = property.type === "title";
  const value = row.values[property.id];
  const quickAdd = editing && isTitle && !!handlers.quickAdd?.(row.id);

  useLayoutEffect(() => {
    const cell = ref.current;
    if (!editing || !cell) return;
    activateCell(cell);
    const focused = document.activeElement;
    const clickX = handlers.takeCaretX?.() ?? null;
    if (isTextField(focused) && cell.contains(focused)) {
      if (initial !== null) setFieldValue(focused, initial);
      else if (clickX !== null) placeCaretAt(focused, clickX);
      return;
    }
    let observer: MutationObserver | null = null;
    const frame = requestAnimationFrame(() => {
      const mode = focusWithin(cell);
      if (mode === "none") {
        handlers.endEdit();
        return;
      }
      const field = document.activeElement;
      if (initial !== null && isTextField(field) && (cell.contains(field) || inPopper(field)))
        setFieldValue(field, initial);
      if (mode === "popover") {
        observer = new MutationObserver(() => {
          if (!cell.querySelector("[aria-expanded=true]")) handlers.endEdit();
        });
        observer.observe(cell, {
          attributes: true,
          subtree: true,
          attributeFilter: ["aria-expanded"],
        });
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [editing]);

  const interactive = editing || INTERACTIVE.has(property.type);

  return (
    <div
      ref={ref}
      data-cell=""
      data-row={row.id}
      data-section={section}
      data-col={property.id}
      className={cn(
        "relative flex shrink-0 px-2",
        lines && "border-r border-[var(--border)]",
        wrap ? "items-start py-[6px]" : "items-center overflow-hidden",
        left !== undefined && "z-[5] bg-[var(--bg-primary)]",
        lastFrozen && "group-data-[scrolled-x]/table:shadow-[1px_0_0_var(--border-strong)]",
        editing && "z-[7]",
      )}
      style={{ width, ...(left !== undefined ? stickyStyle(left) : {}) }}
      id={id}
      role="gridcell"
      aria-selected={active || inRange || undefined}
    >
      {nest ? (
        <SubToggle
          row={row}
          nest={nest}
          inline={!!toggleOnTitle}
          onToggle={() => handlers.toggleSub(row.id)}
        />
      ) : null}
      <div
        data-cell-content=""
        className={cn(
          // Above the colour-rule tint and the range highlight, which are drawn after it.
          "relative z-[1] flex min-w-0 flex-1 items-center",
          !interactive && "pointer-events-none",
          wrap && "whitespace-normal break-words",
          !icons && "[&_[data-title-icon]]:hidden",
        )}
      >
        {quickAdd ? (
          <QuickAddField ref={quick}>
            <PropertyCell
              property={property}
              row={row}
              value={value}
              readOnly={readOnly}
              variant="cell"
              onChange={(next) => {
                const read = quick.current?.read(inlineToPlain(next), row.values);
                if (read?.count && handlers.commitValues)
                  handlers.commitValues(row.id, {
                    [property.id]: plainToInline(read.title),
                    ...read.values,
                  });
                else handlers.commit(row.id, property.id, next);
              }}
            />
          </QuickAddField>
        ) : editing ? (
          <PropertyCell
            property={property}
            row={row}
            value={value}
            readOnly={readOnly}
            variant="cell"
            onChange={(next) => handlers.commit(row.id, property.id, next)}
          />
        ) : (
          <CellDisplay
            property={property}
            row={row}
            value={value}
            wrap={wrap}
            icons={icons}
            readOnly={readOnly}
            onChange={(next) => handlers.commit(row.id, property.id, next)}
          />
        )}
      </div>
      {isTitle && !editing ? (
        <button
          type="button"
          tabIndex={-1}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => handlers.openRow(row.id)}
          aria-label={`Open ${row.title || "Untitled"}`}
          className={cn(
            rowReveal,
            "absolute right-1.5 z-[2] flex h-[22px] items-center gap-1 rounded-[6px] bg-[var(--bg-primary)] px-1.5 text-[12px] font-medium text-[var(--text-secondary)] shadow-[var(--shadow-card)] hover:bg-[var(--bg-sidebar)] hover:text-[var(--text-primary)] active:bg-[var(--bg-hover)]",
            // Centred on the title in tall rows; with wrapping, level with its first line.
            wrap ? "top-[5px]" : "top-1/2 -translate-y-1/2",
          )}
        >
          <Maximize2 size={14} aria-hidden /> Open
        </button>
      ) : null}
      {color ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-80"
          style={{ background: chipVar(color) }}
        />
      ) : null}
      {inRange ? (
        <span className="pointer-events-none absolute inset-0 bg-[var(--accent-bg)]" />
      ) : null}
      {active ? (
        <span className="pointer-events-none absolute inset-0 z-[1] rounded-[2px] shadow-[inset_0_0_0_2px_var(--accent)]" />
      ) : null}
    </div>
  );
}

/**
 * The nesting toggle. By default it sits in a slot at the cell's edge, so toggles line up in a
 * column and only the title moves in with depth; with `inline` it follows the indent, beside the
 * title. A row with no sub-items shows it faintly, since opening it offers "New sub-item".
 */
function SubToggle({
  row,
  nest,
  inline,
  onToggle,
}: {
  row: RowDTO;
  nest: SubMeta;
  inline: boolean;
  onToggle: () => void;
}) {
  const indent = nest.depth * 24;
  return (
    <span
      className="flex shrink-0 items-center"
      style={{ paddingLeft: inline ? indent : 0, marginRight: inline ? 0 : undefined }}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={`${nest.expanded ? "Collapse" : "Expand"} sub-items of ${row.title || "Untitled"}`}
        aria-expanded={nest.expanded}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        className={cn(
          "easel-hover flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]",
          nest.children === 0 && !nest.expanded && "opacity-30 hover:opacity-100",
        )}
      >
        <ChevronRight
          size={14}
          className={cn("transition-transform", nest.expanded && "rotate-90")}
        />
      </button>
      {inline ? null : <span aria-hidden className="shrink-0" style={{ width: indent }} />}
    </span>
  );
}

const textClass = (wrap: boolean) =>
  wrap ? "whitespace-pre-wrap break-words leading-[20px]" : "truncate";

type CellDisplayProps = {
  property: PropertyDTO;
  row: RowDTO;
  value: any;
  wrap: boolean;
  icons: boolean;
  readOnly: boolean;
  onChange: (value: unknown) => void;
};

/**
 * A cell at rest, with what suggestions add (docs/suggestions.md): your own suggested value while
 * you suggest, a chip when anyone has suggested a change, and on the title, the lock of a
 * restricted row and the strike of a row someone suggested removing.
 */
function CellDisplay(props: CellDisplayProps) {
  const { suggestions, suggesting, currentUserId, database } = useDatabase();
  const { property, row } = props;
  const ai = useCellAi(database.pageId, row.id, property.id);
  if (ai === "pending") return <AiPendingCell rowId={row.id} />;
  if (ai !== null)
    return (
      <span
        className="ai-cell-reveal flex min-w-0 flex-1 items-center"
        style={{ "--ai-step": ai } as Record<string, number>}
      >
        <CellDisplaySettled {...props} />
      </span>
    );
  return <CellDisplaySettled {...props} />;
}

/** A cell autofill is writing: a shimmer the length a value might be, until it arrives. */
function AiPendingCell({ rowId }: { rowId: string }) {
  // Varied by row, so a column of waiting cells doesn't read as one bar.
  let hash = 0;
  for (const ch of rowId) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  const width = 42 + (Math.abs(hash) % 46);
  return (
    <span className="ai-cell-pending" aria-label="Filling with AI" role="status">
      <span style={{ width: `${width}%` }} />
    </span>
  );
}

function CellDisplaySettled(props: CellDisplayProps) {
  const { suggestions, suggesting, currentUserId } = useDatabase();
  const { property, row } = props;
  const list = suggestions?.byCell.get(`${row.id}:${property.id}`);
  const mine = suggesting ? list?.find((s) => s.author.id === currentUserId) : undefined;
  const locked = !!row.restricted && !row.restricted.member && row.restricted.mode === "comment";
  const guarded = locked && !suggesting ? { ...props, readOnly: true } : props;
  const shown = mine ? { ...guarded, value: mine.after } : guarded;
  const removing = property.type === "title" ? suggestions?.removing.get(row.id) : undefined;
  let body = <CellDisplayBody {...shown} />;
  if (property.type === "title" && (row.restricted || removing))
    body = (
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className={cn("flex min-w-0 flex-1", removing && "suggest-row-removing")}>
          {body}
        </span>
        {row.restricted ? (
          <Tooltip
            label={
              row.restricted.member
                ? `Restricted to ${row.restricted.people === 1 ? "you" : `${row.restricted.people} people`}`
                : "Only the people added to this row can edit it"
            }
          >
            <span
              className="pointer-events-auto flex shrink-0 text-[var(--text-tertiary)]"
              data-restricted={row.restricted.mode}
            >
              <Lock size={12} />
            </span>
          </Tooltip>
        ) : null}
      </span>
    );
  if (!list?.length) return body;
  return (
    <SuggestedCell
      list={list}
      property={property}
      row={row}
      render={(value) => <CellDisplayBody {...props} value={value} wrap={false} />}
    >
      {body}
    </SuggestedCell>
  );
}

function CellDisplayBody({
  property,
  row,
  value,
  wrap,
  icons,
  readOnly,
  onChange,
}: {
  property: PropertyDTO;
  row: RowDTO;
  value: any;
  wrap: boolean;
  icons: boolean;
  readOnly: boolean;
  onChange: (value: unknown) => void;
}) {
  const { members } = useDatabase();
  const config = property.config as any;
  switch (property.type) {
    case "title":
      return (
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          {icons ? <PageIcon icon={row.icon} size={16} className="shrink-0" /> : null}
          <span data-title-text="" className={cn("min-w-0 font-medium", textClass(wrap))}>
            {inlineToPlain(value) || row.title}
          </span>
        </span>
      );
    case "text":
      return <span className={cn("min-w-0", textClass(wrap))}>{inlineToPlain(value)}</span>;
    case "number":
      if (config?.showAs === "bar" || config?.showAs === "ring") break;
      return (
        <span className="min-w-0 flex-1 truncate tabular-nums">
          {formatNumber(value ?? null, config ?? {})}
        </span>
      );
    case "url":
    case "email":
    case "phone": {
      const text = String(value ?? "").trim();
      if (!text) return null;
      const kind =
        property.type === "email" ? "email" : property.type === "phone" ? "phone" : "url";
      const href = safeHref(text, kind);
      // Unsafe links (e.g. a stored javascript: URL) render as plain text, never as a link.
      if (!href) return <span className={cn("min-w-0 truncate", textClass(wrap))}>{text}</span>;
      return (
        <a
          href={href}
          target={property.type === "url" ? "_blank" : undefined}
          rel="noreferrer noopener"
          className={cn(
            "pointer-events-auto min-w-0 underline decoration-[var(--text-quaternary)] underline-offset-2",
            textClass(wrap),
          )}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {text}
        </a>
      );
    }
    case "select":
    case "status":
    case "multi_select": {
      const ids: string[] = Array.isArray(value) ? value : value ? [value] : [];
      if (!ids.length) return null;
      return (
        <span className={cn("flex min-w-0 gap-1", wrap ? "flex-wrap" : "overflow-hidden")}>
          {ids.map((id) => {
            const option = property.options?.find((o) => o.id === id);
            return (
              <Chip
                key={id}
                color={option?.color ?? "default"}
                variant={property.type === "status" ? "status" : "tag"}
                className="shrink-0"
              >
                {option?.name ?? "Unknown"}
              </Chip>
            );
          })}
        </span>
      );
    }
    case "date":
      return value?.start ? (
        <span className={cn("min-w-0", textClass(wrap))}>{formatDateValue(value, config)}</span>
      ) : null;
    case "person":
      return <People ids={Array.isArray(value) ? value : []} members={members} wrap={wrap} />;
  }
  return (
    <PropertyCellBody
      property={property}
      row={row}
      value={value}
      readOnly={readOnly}
      variant="cell"
      onChange={onChange}
    />
  );
}

function People({
  ids,
  members,
  wrap,
}: {
  ids: string[];
  members: DatabaseMember[];
  wrap: boolean;
}) {
  if (!ids.length) return null;
  return (
    <span className={cn("flex min-w-0 items-center gap-1", wrap ? "flex-wrap" : "overflow-hidden")}>
      {ids.map((id) => {
        const member = members.find((m) => m.id === id);
        return (
          <span key={id} className="flex shrink-0 items-center gap-1.5 pr-1">
            <Avatar name={member?.name ?? "?"} src={member?.avatarUrl} userId={id} size={20} />
            <span className="truncate text-[14px]">{member?.name ?? "Unknown"}</span>
          </span>
        );
      })}
    </span>
  );
}
