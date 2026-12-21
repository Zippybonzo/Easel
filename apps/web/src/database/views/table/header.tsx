"use client";

import { autofillOf } from "@/ai/autofill";
import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import type { MenuInput } from "@/lib/menu-entries";
import { AiMark } from "@/ui/ai/mark";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/ui/context-menu";
import { Icon } from "@/ui/icon";
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUp,
  Calculator,
  Filter,
  Pencil,
  Pin,
  PinOff,
  Plus,
  WrapText,
} from "@/ui/icons";
import { Checkbox } from "@/ui/inputs";
import { MenuSeparator } from "@/ui/menu";
import { ContextMenuEntries, MenuEntries } from "@/ui/menu-entries";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { type ReactNode, type RefObject, forwardRef, useRef, useState } from "react";
import { aggregationShortLabel } from "../../aggregate";
import { propertyType } from "../../properties/registry";
import type { DatabaseStore } from "../../store";
import type { AggregationId, PropertyDTO } from "../../types";
import { useDatabase } from "../../ui/context";
import { propertyIconOf, propertyIcons } from "../../ui/layout-meta";
import { NewPropertyMenu } from "../../ui/new-property-menu";
import { PropertyMenu, usePropertyEntries } from "../../ui/property-menu";
import { type ColumnLayout, gutterClass, gutterStyle, stickyStyle } from "./cell";
import { contentWidth } from "./dom";
import { ADD_COLUMN_WIDTH } from "./layout";
import { type TableOptions, tableOptions, wrapPatch } from "./options";

export const TableHeader = forwardRef<
  HTMLDivElement,
  {
    store: DatabaseStore;
    layout: ColumnLayout;
    allSelected: boolean;
    someSelected: boolean;
    onSelectAll: (on: boolean) => void;
    onWheelX: (dx: number) => void;
    /** Drawn just above the header row and sticky with it: the bulk actions bar. */
    bar?: ReactNode;
    /** Where the header sticks, below any sticky bar of the page around it. */
    stickyTop?: number;
  }
>(function TableHeader(
  { store, layout, allSelected, someSelected, onSelectAll, onWheelX, bar, stickyTop = 0 },
  ref,
) {
  const { properties, widths, lefts, frozen, win } = layout;
  const { readOnly } = useDatabase();
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<ColumnDrag | null>(null);

  // Drags a column header along the row. Positions are measured once, at press time, so the
  // dragged header's own transform never moves the reference it is measured against.
  const beginDrag = (from: number, startX: number, closeMenu: () => void) => {
    const row = rowRef.current;
    if (readOnly || !row) return;
    const geometry = columnGeometry(row, properties, widths, frozen);
    if (!geometry) return;
    let active = false;
    let place: ColumnDrag = { from, dx: 0, to: from, marker: 0 };
    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - startX;
      if (!active) {
        if (Math.abs(dx) < DRAG_DISTANCE) return;
        active = true;
        // The header's menu opens on press, so it is closed once the press becomes a drag.
        closeMenu();
        document.body.style.cursor = "grabbing";
        document.body.style.userSelect = "none";
      }
      place = dropPlace(geometry, widths, from, dx);
      const next = place;
      setDrag((prev) => (prev && sameDrag(prev, next) ? prev : next));
    };
    const finish = (cancelled: boolean) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      if (!active) return;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      // The release may still send a click to the header; that click must not open its menu.
      const swallow = (e: MouseEvent) => {
        e.stopPropagation();
        e.preventDefault();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
      setDrag(null);
      if (!cancelled && place.to !== from) reorder(from, place.to);
    };
    const onUp = () => finish(false);
    const onCancel = () => finish(true);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  // Moves a column to a new place among the shown ones. Hidden properties keep their places
  // in the saved list, and the title stays in it, so nothing is hidden or lost by a drag.
  const reorder = (from: number, to: number) => {
    const next = properties.map((p) => p.id).filter((_, i) => i !== from);
    next.splice(to, 0, properties[from]!.id);
    const base = store.view?.visibleProperties ?? store.database?.properties.map((p) => p.id) ?? [];
    store.updateView({
      visibleProperties: [...next, ...base.filter((id) => !next.includes(id))],
    });
  };

  const column = (i: number) => (
    <ColumnHeader
      key={properties[i]!.id}
      property={properties[i]!}
      index={i}
      width={widths[i]!}
      left={i < frozen ? lefts[i] : undefined}
      lastFrozen={i === frozen - 1}
      wrap={layout.wrap[i]!}
      lines={layout.lines}
      store={store}
      properties={properties}
      dragOffset={drag?.from === i ? drag.dx : null}
      onDragStart={readOnly ? undefined : (x, closeMenu) => beginDrag(i, x, closeMenu)}
    />
  );
  const columns = [];
  for (let i = 0; i < frozen; i++) columns.push(column(i));
  if (win.before)
    columns.push(<div key="before" className="shrink-0" style={{ width: win.before }} />);
  for (let i = win.start; i < win.end; i++) columns.push(column(i));
  if (win.after)
    columns.push(<div key="after" className="shrink-0" style={{ width: win.after }} />);

  return (
    <div className="sticky z-20" style={{ top: stickyTop }} data-no-marquee>
      {bar}
      <div
        ref={ref}
        className="overflow-hidden bg-[var(--bg-primary)]"
        onWheel={(e) => {
          if (e.deltaX) onWheelX(e.deltaX);
        }}
      >
        <div
          ref={rowRef}
          className="relative flex h-[34px] min-w-max items-stretch border-y border-[var(--border)] text-[14px] text-[var(--text-secondary)] [--row-tint:transparent]"
          role="row"
        >
          <div
            className={cn(
              gutterClass,
              // In the margin, the gutter covers the header's top rule as it does every bottom one.
              "group/all flex items-center justify-end pr-1 md:group-data-[hang]/table:mt-[-1px]",
            )}
            style={gutterStyle}
            data-gutter
          >
            <span
              className={cn(
                "flex h-6 w-5 items-center justify-center transition-opacity group-hover/all:opacity-100 group-focus-within/all:opacity-100 [@media(pointer:coarse)]:opacity-100",
                someSelected ? "opacity-100" : "opacity-0",
              )}
            >
              <Checkbox
                checked={allSelected}
                onCheckedChange={onSelectAll}
                aria-label="Select all rows"
              />
            </span>
          </div>
          {columns}
          {drag ? (
            <div
              aria-hidden
              className="pointer-events-none absolute bottom-1 top-1 z-30 w-[2px] rounded-full bg-[var(--accent)]"
              style={{ left: drag.marker - 1 }}
            />
          ) : null}
          {readOnly ? (
            <div className="shrink-0" style={{ width: ADD_COLUMN_WIDTH }} />
          ) : (
            // Pinned to the right edge once the columns overflow, so the header never just stops.
            <div
              className="z-[6] flex shrink-0 items-center justify-center bg-[var(--bg-primary)] sm:sticky sm:right-0"
              style={{ width: ADD_COLUMN_WIDTH }}
            >
              <Tooltip label="Add a property">
                <span className="flex">
                  <NewPropertyMenu store={store}>
                    <button
                      type="button"
                      className="easel-hover easel-press flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-secondary)]"
                      aria-label="Add a property"
                    >
                      <Plus size={14} />
                    </button>
                  </NewPropertyMenu>
                </span>
              </Tooltip>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

function ColumnHeader({
  property,
  index,
  width,
  left,
  lastFrozen,
  wrap,
  lines,
  store,
  properties,
  dragOffset,
  onDragStart,
}: {
  property: PropertyDTO;
  index: number;
  width: number;
  left?: number;
  lastFrozen: boolean;
  wrap: boolean;
  lines: boolean;
  store: DatabaseStore;
  properties: PropertyDTO[];
  /** How far this header is dragged along the row, while it is being moved. */
  dragOffset: number | null;
  /** Starts a reorder drag from a press at `startX`; `closeMenu` shuts this header's menu. */
  onDragStart?: (startX: number, closeMenu: () => void) => void;
}) {
  const [resizing, setResizing] = useState(false);
  const [editing, setEditing] = useState(false);
  const editRequested = useRef(false);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const { readOnly } = useDatabase();

  // Double-clicking the edge fits the column to what it shows, as in a spreadsheet.
  const fit = () => {
    const grid = headerRef.current?.closest("[role=grid]");
    if (!grid || readOnly) return;
    setWidth(store, property.id, contentWidth(grid, property.id));
  };

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    let next = width;
    setResizing(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const apply = (value: number) => {
      next = Math.max(80, Math.round(value));
      for (const node of document.querySelectorAll<HTMLElement>(`[data-col="${property.id}"]`))
        node.style.width = `${next}px`;
    };
    const move = (ev: PointerEvent) => apply(width + ev.clientX - startX);
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setResizing(false);
      if (next !== width)
        store.updateView({
          options: {
            columnWidths: { ...(store.view?.options.columnWidths ?? {}), [property.id]: next },
          },
        });
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={readOnly}>
        <div
          ref={headerRef}
          data-col={property.id}
          className={cn(
            "group/col relative flex shrink-0 items-center px-1",
            lines && "border-r border-[var(--border)]",
            left !== undefined && "z-[5] bg-[var(--bg-primary)]",
            lastFrozen && "group-data-[scrolled-x]/table:shadow-[1px_0_0_var(--border-strong)]",
            dragOffset !== null &&
              "z-30 bg-[var(--bg-primary)] opacity-90 shadow-[0_4px_12px_rgba(0,0,0,0.15)]",
          )}
          style={{
            width,
            ...(left !== undefined ? stickyStyle(left) : {}),
            ...(dragOffset !== null ? { transform: `translateX(${dragOffset}px)` } : {}),
          }}
          role="columnheader"
          onPointerDown={
            onDragStart
              ? (e) => {
                  if (e.button !== 0) return;
                  onDragStart(e.clientX, () => setEditing(false));
                }
              : undefined
          }
        >
          <PropertyMenu
            property={property}
            store={store}
            open={editing}
            onOpenChange={setEditing}
            extra={
              <ColumnMenuExtras
                property={property}
                index={index}
                wrap={wrap}
                store={store}
                properties={properties}
                width={width}
                headerRef={headerRef}
              />
            }
          >
            <button
              type="button"
              className="easel-hover flex h-[26px] min-w-0 flex-1 items-center gap-1.5 rounded-[6px] px-1.5 text-left hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)] group-data-[state=open]/col:bg-[var(--bg-hover)]"
            >
              <Icon
                name={propertyIconOf(property)}
                size={14}
                className="shrink-0 text-[var(--text-tertiary)]"
                aria-hidden
              />
              <span className="truncate">{property.name}</span>
              {autofillOf(property) ? (
                <AiMark size={12} className="shrink-0" title="Autofilled by AI" />
              ) : null}
            </button>
          </PropertyMenu>
          <div
            onPointerDown={readOnly ? undefined : startResize}
            onDoubleClick={fit}
            className={cn(
              "absolute -right-[5px] top-0 z-20 flex h-full w-[9px] justify-center",
              !readOnly && "cursor-col-resize",
            )}
            role="separator"
            aria-orientation="vertical"
            aria-label={`Resize ${property.name}`}
          >
            <span
              className={cn(
                "h-full w-[3px] rounded-full bg-[var(--accent)] transition-opacity",
                resizing ? "opacity-100" : "opacity-0 hover:opacity-60",
              )}
            />
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent
        onCloseAutoFocus={(event) => {
          if (!editRequested.current) return;
          editRequested.current = false;
          event.preventDefault();
        }}
      >
        <ColumnContextMenuBody
          property={property}
          index={index}
          wrap={wrap}
          store={store}
          properties={properties}
          width={width}
          headerRef={headerRef}
          onEdit={() => {
            editRequested.current = true;
            setEditing(true);
          }}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}

function ColumnContextMenuBody({ onEdit, ...props }: ColumnEntryProps & { onEdit: () => void }) {
  const { property, store } = props;
  const entries = usePropertyEntries(property, store);
  const { toast } = useToast();
  if (!store.view || !store.database) return null;
  return (
    <ContextMenuEntries
      entries={[
        { type: "item", label: "Edit property", icon: <Pencil size={15} />, onSelect: onEdit },
        { type: "separator" },
        ...columnEntries({
          ...props,
          onError: (message) => toast(message, { tone: "error" }),
        }),
        { type: "separator" },
        entries.type,
        ...entries.manage,
        { type: "separator" },
        entries.remove,
      ]}
    />
  );
}

type ColumnEntryProps = {
  property: PropertyDTO;
  index: number;
  wrap: boolean;
  store: DatabaseStore;
  properties: PropertyDTO[];
  width: number;
  headerRef: RefObject<HTMLDivElement | null>;
};

/** Pointer travel, in px, before a press on a header counts as a drag rather than a click. */
const DRAG_DISTANCE = 4;

type ColumnDrag = {
  /** Index, among the shown columns, of the column being dragged. */
  from: number;
  /** Pointer travel since the press. */
  dx: number;
  /** Where it would land: an index among the other columns. */
  to: number;
  /** Row-relative x of the drop line. */
  marker: number;
};

/**
 * Row-relative left edge of every shown column, measured from one rendered, scrolling column.
 * Frozen columns stick to the scroller's edge, so they are not used as the reference.
 */
function columnGeometry(
  row: HTMLElement,
  properties: PropertyDTO[],
  widths: number[],
  frozen: number,
): { starts: number[]; end: number } | null {
  const rowLeft = row.getBoundingClientRect().left;
  const cells = [...row.querySelectorAll<HTMLElement>("[data-col]")].map((cell) => ({
    cell,
    index: properties.findIndex((p) => p.id === cell.dataset.col),
  }));
  const anchor = cells.find((c) => c.index >= frozen) ?? cells.find((c) => c.index >= 0) ?? null;
  if (!anchor || anchor.index < 0) return null;
  const origin = anchor.cell.getBoundingClientRect().left - rowLeft;
  const starts: number[] = [];
  let at = origin - widths.slice(0, anchor.index).reduce((sum, w) => sum + w, 0);
  for (const w of widths) {
    starts.push(at);
    at += w;
  }
  return { starts, end: at };
}

/** Where a column dragged by `dx` would land, and where its drop line goes. */
function dropPlace(
  geometry: { starts: number[]; end: number },
  widths: number[],
  from: number,
  dx: number,
): ColumnDrag {
  const { starts, end } = geometry;
  const center = starts[from]! + dx + widths[from]! / 2;
  const others: number[] = [];
  for (let i = 0; i < widths.length; i++) if (i !== from) others.push(i);
  // Lands after every other column whose middle the dragged column has passed.
  const to = others.filter((i) => starts[i]! + widths[i]! / 2 < center).length;
  const next = others[to];
  const marker = next === undefined ? end : starts[next]!;
  return { from, dx, to, marker };
}

function sameDrag(a: ColumnDrag, b: ColumnDrag) {
  return a.from === b.from && a.dx === b.dx && a.to === b.to && a.marker === b.marker;
}

const WIDTHS = [
  { value: "120", label: "Narrow" },
  { value: "180", label: "Medium" },
  { value: "280", label: "Wide" },
  { value: "400", label: "Extra wide" },
];

const setWidth = (store: DatabaseStore, propertyId: string, width: number) =>
  store.updateView({
    options: { columnWidths: { ...(store.view?.options.columnWidths ?? {}), [propertyId]: width } },
  });

function columnEntries({
  property,
  index,
  wrap,
  store,
  properties,
  width,
  headerRef,
  onError,
}: ColumnEntryProps & { onError: (message: string) => void }): MenuInput[] {
  const { view, database, updateView, refresh } = store;
  if (!view || !database) return [];
  const options: TableOptions = tableOptions(view);
  const core = propertyType(property.type);
  const configured = view.options.aggregations ?? {};
  const agg = (configured[property.id] ?? "none") as AggregationId;
  const frozenHere = options.frozenPropertyId === property.id;

  const sortBy = (direction: "asc" | "desc") =>
    updateView({
      sorts: [
        { property: property.id, direction },
        ...view.sorts.filter((s) => s.property !== property.id),
      ],
    });

  const addFilter = () => {
    const filter = view.filter ?? { op: "and" as const, conditions: [] };
    updateView({
      filter: {
        ...filter,
        conditions: [
          ...filter.conditions,
          { property: property.id, operator: core.filterOperators[0] ?? "is", value: null },
        ],
      },
    });
    window.dispatchEvent(new CustomEvent("easel:open-filter", { detail: { viewId: view.id } }));
  };

  const insert = async (at: number) => {
    try {
      const res = await apiPost<{ property: PropertyDTO }>(
        `/api/databases/${database.pageId}/properties`,
        { name: "Property", type: "text" },
      );
      const ids = properties.map((p) => p.id);
      ids.splice(Math.max(0, Math.min(ids.length, at)), 0, res.property.id);
      updateView({ visibleProperties: ids });
      refresh();
    } catch (e) {
      onError((e as Error).message || "Couldn’t add the property");
    }
  };

  return [
    {
      type: "item",
      label: "Sort ascending",
      icon: <ArrowUp size={15} />,
      onSelect: () => sortBy("asc"),
    },
    {
      type: "item",
      label: "Sort descending",
      icon: <ArrowDown size={15} />,
      onSelect: () => sortBy("desc"),
    },
    { type: "item", label: "Filter", icon: <Filter size={15} />, onSelect: addFilter },
    {
      type: "sub",
      label: `Calculate${agg !== "none" ? `: ${aggregationShortLabel[agg] ?? agg}` : ""}`,
      icon: <Calculator size={15} />,
      entries: [
        {
          type: "radios",
          value: agg,
          onChange: (next) =>
            updateView({
              options: { aggregations: { ...configured, [property.id]: next as AggregationId } },
            }),
          options: core.aggregations.map((a) => ({
            value: a,
            label: a === "none" ? "None" : (aggregationShortLabel[a] ?? a),
          })),
        },
      ],
    },
    { type: "separator" },
    {
      type: "check",
      label: "Wrap text",
      icon: <WrapText size={15} />,
      checked: wrap,
      onChange: (on) => updateView({ options: wrapPatch(options, property.id, on) }),
    },
    {
      type: "sub",
      label: "Width",
      icon: <ArrowLeftRight size={15} />,
      entries: [
        {
          type: "item",
          label: "Fit to content",
          onSelect: () => {
            const grid = headerRef.current?.closest("[role=grid]");
            if (grid) setWidth(store, property.id, contentWidth(grid, property.id));
          },
        },
        { type: "separator" },
        {
          type: "radios",
          value: String(width),
          onChange: (next) => setWidth(store, property.id, Number(next)),
          options: WIDTHS,
        },
      ],
    },
    {
      type: "item",
      label: frozenHere ? "Unfreeze columns" : "Freeze up to column",
      icon: frozenHere ? <PinOff size={15} /> : <Pin size={15} />,
      onSelect: () =>
        updateView({ options: { frozenPropertyId: frozenHere ? null : property.id } }),
    },
    {
      type: "item",
      label: "Insert left",
      icon: <ArrowLeftToLine size={15} />,
      onSelect: () => void insert(index),
    },
    {
      type: "item",
      label: "Insert right",
      icon: <ArrowRightToLine size={15} />,
      onSelect: () => void insert(index + 1),
    },
  ];
}

function ColumnMenuExtras(props: ColumnEntryProps) {
  const { toast } = useToast();
  return (
    <>
      <MenuSeparator />
      <MenuEntries
        entries={columnEntries({
          ...props,
          onError: (message) => toast(message, { tone: "error" }),
        })}
      />
    </>
  );
}
