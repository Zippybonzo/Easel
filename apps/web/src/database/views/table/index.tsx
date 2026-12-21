"use client";

import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { apiDelete, apiPatch, apiPost } from "@/lib/fetcher";
import { dragDropAnimation } from "@/lib/motion";
import { inlineToPlain } from "@/lib/rich-text";
import { ChevronDown, ChevronRight, GripVertical, Plus } from "@/ui/icons";
import {
  Menu,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@/ui/menu";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import {
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { aggregateRows, aggregationShortLabel, formatAggregation } from "../../aggregate";
import { type RowColors, rowColors } from "../../color-rules";
import { wrapsInTable } from "../../lines";
import { localeDateOrder, viewerTimezone } from "../../properties/date";
import { propertyType } from "../../properties/registry";
import type { DatabaseStore } from "../../store";
import type {
  AggregationId,
  ColorRule,
  GroupResult,
  PropertyDTO,
  RowDTO,
  ViewDTO,
} from "../../types";
import { type SubMeta, type SubNew, nestRows, parentPropertyOf } from "./sub-items";

/** Conditional colours per row object, so an unchanged row is not re-evaluated on every render. */
const colorCache = new WeakMap<
  RowDTO,
  { rules: ColorRule[]; props: PropertyDTO[]; colors: RowColors | null }
>();
import { recentAutofillRequest } from "../../ui/autofill-request";
import { BulkActionBar } from "../../ui/bulk-actions";
import type { CellPatch } from "../../ui/bulk-values";
import { useDatabase } from "../../ui/context";
import { DescribeRowsInput } from "../../ui/describe-bar";
import { importRows, importSummary, isTableFile } from "../../ui/import-rows";
import { LoadMore } from "../../ui/load-more";
import { orderedSelection, spanInBand } from "../../ui/marquee";
import { type RowAction, deleteRows } from "../../ui/row-operations";
import { NUMBER_FORMAT_NAMES } from "../../ui/suggest";
import { pressedOn, stickyTopFor, useMarquee } from "../../ui/use-marquee";
import { useRowActions } from "../../ui/use-row-actions";
import { GroupCount, GroupLabel, newRowClass } from "../shared";
import {
  type ColumnLayout,
  EMPTY_ROW_STATE,
  type GridHandlers,
  type RowState,
  TableRow,
  cellDomId,
  gutterClass,
  gutterStyle,
  stickyStyle,
} from "./cell";
import { clipboardMatrix, serialiseHTML, serialiseTSV } from "./clipboard";
import {
  focusPast,
  inPopper,
  isTextField,
  isWindow,
  onTitleText,
  openContextMenu,
  scrollHostBy,
  scrollParentOf,
  viewportOf,
} from "./dom";
import {
  type CellPos,
  type GridRange,
  type MoveKey,
  isPrintableKey,
  isSingleCell,
  moveKeyOf,
  movePos,
  rangeOf,
  samePos,
  toggleRowSelection,
} from "./grid";
import { TableHeader } from "./header";
import {
  ADD_COLUMN_WIDTH,
  GROUP_HEIGHT,
  GUTTER_WIDTH,
  type GridItem,
  type GridSection,
  NARROW_TABLE_QUERY,
  buildItems,
  buildSections,
  fitFrozen,
  frozenCount,
  itemSizes,
} from "./layout";
import { valuesForFilter } from "./new-row";
import { tableOptions, wrapOf } from "./options";
import {
  type CellValues,
  type GridTextCtx,
  copyMatrix,
  inverseOf,
  pastedNumberFormats,
  planClear,
  planPaste,
} from "./paste";
import { isNewColumn, planColumns } from "./paste-columns";
import { useColumnWindow, useElementWidth, useRowWindow } from "./use-window";
import { prefixOffsets, scrollToReveal, stickyLefts } from "./virtual";

const ROW_HEIGHTS = { small: 33, medium: 44, large: 60 };
const HEADER_HEIGHT = 34;
const PASTE_ROW_LIMIT = 500;
const UNDO_LIMIT = 20;
const TYPE_TO_EDIT = new Set([
  "title",
  "text",
  "number",
  "url",
  "email",
  "phone",
  "select",
  "multi_select",
  "status",
  "person",
  "relation",
]);
const CLICK_TOGGLES = new Set(["checkbox", "button"]);
const DRAG_INSTRUCTIONS = {
  draggable:
    "Drag to move the row. Without dragging, press Enter for the row menu, which has Move up and Move down.",
};
// Like Notion, these open their picker on the first click instead of selecting first.
const OPEN_ON_CLICK = new Set([
  "select",
  "multi_select",
  "status",
  "person",
  "date",
  "relation",
  "files",
  "place",
]);
// Presses here keep their own meaning; anywhere else in the table starts a rectangle.
const NO_MARQUEE = [
  "[data-cell]",
  "[data-no-marquee]",
  "button",
  "a[href]",
  "input",
  "textarea",
  "select",
  "[role=checkbox]",
  "[role=separator]",
  "[contenteditable=true]",
].join(", ");

type Selection = {
  section: string;
  anchorRow: string;
  anchorCol: string;
  focusRow: string;
  focusCol: string;
};
type Editing = { rowId: string; colId: string; initial: string | null };
type UndoEntry = {
  restore: CellValues[];
  created: string[];
  deleted?: string[];
  /** Properties a paste added for columns the table didn't have. */
  properties?: string[];
  /** The title property's name before a paste renamed it. */
  renamed?: { id: string; name: string };
};
type Resolved = { section: string; anchor: CellPos; focus: CellPos; range: GridRange };

const columnWidth = (property: PropertyDTO, view: ViewDTO | null): number =>
  view?.options.columnWidths?.[property.id] ??
  property.width ??
  (property.type === "title" ? 280 : 180);

export function TableView({ store, hang }: { store: DatabaseStore; hang?: boolean }) {
  const { database, view, rows, groups, aggregations, updateView } = store;
  const {
    readOnly: structureReadOnly,
    suggesting,
    openRow,
    members,
    pageRefs,
    fileRefs,
    updateValue,
    currentUserId,
    rowsComplete,
  } = useDatabase();
  // Suggesting: cells take edits (the store keeps them as suggestions) while the database's
  // structure (columns, order, imports) stays as it is.
  const readOnly = structureReadOnly && !suggesting;
  const { toast } = useToast();
  const ai = useAi();
  // “or describe rows to add…” sits beside New (see `DescribeRowsInput`).
  const describable = !groups && !structureReadOnly && !suggesting && ai.can("autofill");
  const rowActions = useRowActions();
  const gridId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const rowAnchor = useRef<string | null>(null);
  const [sel, setSel] = useState<Selection | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const undoStack = useRef<UndoEntry[]>([]);
  const cancelEdit = useRef(false);
  const drag = useRef<{ section: string } | null>(null);
  const pendingEdit = useRef(false);
  const caretX = useRef<number | null>(null);
  // Where the keyboard was last, so focus coming back to the grid picks up there.
  const lastSel = useRef<Selection | null>(null);
  // A row just added from this table, whose title takes the caret once it renders.
  const pendingNew = useRef<{ id: string; section: string } | null>(null);
  // The row just added: its title's first commit reads quick add ("Call supplier fri @ada").
  const quickAddRow = useRef<string | null>(null);
  useEffect(() => {
    if (editing && editing.rowId !== quickAddRow.current) quickAddRow.current = null;
  }, [editing]);
  const [pendingTick, setPendingTick] = useState(0);
  const [collapsedLocal, setCollapsedLocal] = useState<Set<string> | null>(null);
  const collapsed = useMemo(
    () => collapsedLocal ?? new Set(view?.group?.collapsed ?? []),
    [collapsedLocal, view?.group?.collapsed],
  );
  const [dragging, setDragging] = useState<RowDTO | null>(null);
  const [dropping, setDropping] = useState(false);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const visibleProps = useMemo(() => {
    if (!database) return [];
    const ids = view?.visibleProperties ?? database.properties.map((p) => p.id);
    const ordered = [...database.properties].sort((a, b) => {
      const ia = ids.indexOf(a.id);
      const ib = ids.indexOf(b.id);
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
    });
    return ordered.filter((p) => ids.includes(p.id) || p.type === "title");
  }, [database?.properties, view?.visibleProperties]);

  const editableOrder = useMemo(() => {
    const shown = new Set(visibleProps.map((p) => p.id));
    return [...visibleProps, ...(database?.properties ?? []).filter((p) => !shown.has(p.id))];
  }, [visibleProps, database?.properties]);

  const options = useMemo(() => (view ? tableOptions(view) : {}), [view?.options]);
  const widths = useMemo(
    () => visibleProps.map((p) => columnWidth(p, view)),
    [visibleProps, view?.options.columnWidths],
  );
  const wrapFlags = useMemo(
    () => visibleProps.map((p) => wrapOf(options, p.id, wrapsInTable(p))),
    [visibleProps, options],
  );
  const anyWrap = wrapFlags.some(Boolean);
  const titleId = database?.properties.find((p) => p.type === "title")?.id ?? null;
  const gutter = useGutterWidth();
  const scrollerWidth = useElementWidth(scrollerRef, !!database && !!view);
  const frozen = fitFrozen(
    widths,
    frozenCount(
      visibleProps.map((p) => p.id),
      options.frozenPropertyId,
      titleId,
    ),
    gutter,
    scrollerWidth,
  );
  const lefts = useMemo(() => stickyLefts(widths, frozen, gutter), [widths, frozen, gutter]);
  const colOffsets = useMemo(() => prefixOffsets(widths), [widths]);
  const colWin = useColumnWindow(scrollerRef, headerRef, widths, frozen);
  const rowHeight = ROW_HEIGHTS[view?.options.rowHeight ?? "small"];
  const lines = view?.options.showVerticalLines !== false;
  const icons = view?.options.pageIcons !== false;
  const layout = useMemo<ColumnLayout>(
    () => ({
      properties: visibleProps,
      widths,
      lefts,
      frozen,
      win: colWin,
      wrap: wrapFlags,
      rowHeight,
      measured: anyWrap,
      lines,
      icons,
      idPrefix: gridId,
    }),
    [
      visibleProps,
      widths,
      lefts,
      frozen,
      colWin,
      wrapFlags,
      rowHeight,
      anyWrap,
      lines,
      icons,
      gridId,
    ],
  );

  const subSettings = view?.options.subItems ?? null;
  const subNested = (subSettings?.mode ?? "nested") === "nested";
  const parentProperty = useMemo(
    () => (subSettings && database ? parentPropertyOf(database.properties, subSettings) : null),
    [subSettings, database],
  );
  const [expandedSubs, setExpandedSubs] = useState<ReadonlySet<string>>(new Set());
  const toggleSub = (rowId: string) =>
    setExpandedSubs((prev) => {
      const next = new Set(prev);
      if (!next.delete(rowId)) next.add(rowId);
      return next;
    });
  const nested = useMemo(() => {
    const empty = { meta: new Map<string, SubMeta>(), after: new Map<string, SubNew[]>() };
    if (!subSettings || !subNested) return { sections: null, ...empty };
    const base = buildSections(rows, groups, store.hasMore);
    let meta = empty.meta;
    let after = empty.after;
    const out = base.map((section) => {
      const result = nestRows(section.rows, subSettings, parentProperty?.id ?? null, expandedSubs);
      meta = new Map([...meta, ...result.meta]);
      after = new Map([...after, ...result.after]);
      return { ...section, rows: result.rows };
    });
    return { sections: out, meta, after };
  }, [subSettings, subNested, rows, groups, store.hasMore, parentProperty, expandedSubs]);
  const sections = useMemo(
    () => nested.sections ?? buildSections(rows, groups, store.hasMore),
    [nested.sections, rows, groups, store.hasMore],
  );
  const sectionMap = useMemo(() => new Map(sections.map((s) => [s.key, s])), [sections]);
  const rowIndex = useMemo(() => {
    const out = new Map<string, Map<string, number>>();
    for (const s of sections) out.set(s.key, new Map(s.rows.map((r, i) => [r.id, i])));
    return out;
  }, [sections]);
  const rowById = useMemo(
    () => new Map(sections.flatMap((s) => s.rows.map((r) => [r.id, r] as const))),
    [sections],
  );
  const colIndex = useMemo(() => new Map(visibleProps.map((p, i) => [p.id, i])), [visibleProps]);
  /** The rows sharing a section (group) with `rowId`, in display order. */
  const sectionRows = (rowId: string): RowDTO[] =>
    sections.find((s) => rowIndex.get(s.key)?.has(rowId))?.rows ?? [];

  const items = useMemo(
    () =>
      buildItems({
        sections,
        groups,
        collapsed,
        canCreate: !readOnly,
        subNew: readOnly ? undefined : nested.after,
      }),
    [sections, groups, collapsed, readOnly, nested.after],
  );
  const itemIndex = useMemo(() => new Map(items.map((item, i) => [item.key, i])), [items]);
  const allIds = useMemo(() => items.flatMap((i) => (i.kind === "row" ? [i.key] : [])), [items]);
  const selectedRef = useRef<ReadonlySet<string>>(selected);
  selectedRef.current = selected;
  const [measured, setMeasured] = useState<Map<string, number>>(() => new Map());
  const offsets = useMemo(
    () => prefixOffsets(itemSizes(items, rowHeight, anyWrap ? measured : undefined)),
    [items, rowHeight, anyWrap, measured],
  );
  const { span, hostRef, printing } = useRowWindow(bodyRef, offsets, Math.min(items.length, 100));

  // The header sticks just below the page's own sticky topbar rather than under it.
  const [stickyTop, setStickyTop] = useState(0);
  const mounted = !!database && !!view;
  useLayoutEffect(() => {
    const measure = () => {
      if (rootRef.current) setStickyTop(stickyTopFor(rootRef.current));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [mounted]);

  // Once the header is stuck there, the bulk bar docks over it instead of above it.
  const [stuck, setStuck] = useState(false);
  const selecting = selected.size > 0;
  useEffect(() => {
    const root = rootRef.current;
    if (!selecting || !root) return setStuck(false);
    const host = scrollParentOf(root);
    let frame = 0;
    const check = () => {
      frame = 0;
      const top = isWindow(host) ? 0 : host.getBoundingClientRect().top;
      setStuck(root.getBoundingClientRect().top < top + stickyTop - 1);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    check();
    host.addEventListener("scroll", schedule, { passive: true });
    return () => {
      host.removeEventListener("scroll", schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [selecting, stickyTop]);

  // The frozen columns cast a line only once something has scrolled under them; at rest it
  // would sit on the cell border and read as a thicker rule.
  const ready = !!database && !!view;
  useEffect(() => {
    const scroller = scrollerRef.current;
    const root = rootRef.current;
    if (!ready || !scroller || !root) return;
    const update = () => root.toggleAttribute("data-scrolled-x", scroller.scrollLeft > 0);
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    return () => scroller.removeEventListener("scroll", update);
  }, [ready]);

  const measureObserver = useRef<ResizeObserver | null>(null);
  const measureNodes = useRef(new Map<string, HTMLElement>());
  const measurePending = useRef(new Map<string, number>());
  const measureFrame = useRef(0);
  useEffect(() => {
    if (!anyWrap || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.rowId;
        if (!id) continue;
        const height =
          entry.borderBoxSize?.[0]?.blockSize ?? entry.target.getBoundingClientRect().height;
        measurePending.current.set(id, Math.round(height));
      }
      if (measureFrame.current) return;
      measureFrame.current = requestAnimationFrame(() => {
        measureFrame.current = 0;
        const pending = measurePending.current;
        measurePending.current = new Map();
        setMeasured((prev) => {
          let changed = false;
          for (const [id, h] of pending) if (prev.get(id) !== h) changed = true;
          if (!changed) return prev;
          const next = new Map(prev);
          for (const [id, h] of pending) next.set(id, h);
          return next;
        });
      });
    });
    measureObserver.current = observer;
    for (const node of measureNodes.current.values()) observer.observe(node);
    return () => {
      observer.disconnect();
      measureObserver.current = null;
      if (measureFrame.current) cancelAnimationFrame(measureFrame.current);
      measureFrame.current = 0;
    };
  }, [anyWrap]);
  const measure = useCallback((rowId: string, node: HTMLElement | null) => {
    const previous = measureNodes.current.get(rowId);
    if (previous === node) return;
    if (previous) measureObserver.current?.unobserve(previous);
    if (node) {
      measureNodes.current.set(rowId, node);
      measureObserver.current?.observe(node);
    } else measureNodes.current.delete(rowId);
  }, []);

  const resolved = useMemo<Resolved | null>(() => {
    if (!sel) return null;
    const index = rowIndex.get(sel.section);
    const ar = index?.get(sel.anchorRow);
    const fr = index?.get(sel.focusRow);
    const ac = colIndex.get(sel.anchorCol);
    const fc = colIndex.get(sel.focusCol);
    if (ar === undefined || fr === undefined || ac === undefined || fc === undefined) return null;
    const anchor = { r: ar, c: ac };
    const focus = { r: fr, c: fc };
    return { section: sel.section, anchor, focus, range: rangeOf(anchor, focus) };
  }, [sel, rowIndex, colIndex]);

  const textCtx = useMemo<GridTextCtx>(
    () => ({
      members: members as GridTextCtx["members"],
      pages: pageRefs,
      files: fileRefs,
      timezone: viewerTimezone(),
      dateOrder: localeDateOrder(),
    }),
    [members, pageRefs, fileRefs],
  );

  const groupValues = useCallback(
    (sectionKey: string): Record<string, unknown> =>
      groups && view?.group?.propertyId ? { [view.group.propertyId]: sectionKey || null } : {},
    [groups, view?.group?.propertyId],
  );

  const focusRoot = () => rootRef.current?.focus({ preventScroll: true });

  const cellNode = (rowId: string, colId: string) =>
    rootRef.current?.querySelector<HTMLElement>(
      `[data-cell][data-row="${CSS.escape(rowId)}"][data-col="${CSS.escape(colId)}"]`,
    ) ?? null;

  const reveal = (section: string, pos: CellPos) => {
    const row = sectionMap.get(section)?.rows[pos.r];
    const index = row ? itemIndex.get(row.id) : undefined;
    const host = hostRef.current;
    const body = bodyRef.current;
    if (index !== undefined && host && body) {
      const viewport = viewportOf(host);
      const top = body.getBoundingClientRect().top - viewport.top;
      scrollHostBy(
        host,
        scrollToReveal({
          start: top + offsets[index]!,
          end: top + offsets[index + 1]!,
          viewStart: 0,
          viewEnd: viewport.height,
          padStart: HEADER_HEIGHT + stickyTop,
          padEnd: 8,
        }),
      );
    }
    const scroller = scrollerRef.current;
    if (scroller && pos.c >= frozen) {
      const left = scroller.scrollLeft;
      scroller.scrollLeft += scrollToReveal({
        start: gutter + colOffsets[pos.c]!,
        end: gutter + colOffsets[pos.c + 1]!,
        viewStart: left,
        viewEnd: left + scroller.clientWidth,
        padStart: gutter + colOffsets[frozen]!,
        padEnd: 8,
      });
    }
  };

  const select = (section: string, anchor: CellPos, focus: CellPos = anchor) => {
    const list = sectionMap.get(section)?.rows ?? [];
    const a = list[anchor.r];
    const f = list[focus.r];
    const ac = visibleProps[anchor.c];
    const fc = visibleProps[focus.c];
    if (!a || !f || !ac || !fc) return;
    setSel({ section, anchorRow: a.id, anchorCol: ac.id, focusRow: f.id, focusCol: fc.id });
  };

  useEffect(() => {
    if (sel) lastSel.current = sel;
  }, [sel]);

  // A property just made from “AI autofill” opens its menu on its own column, which lands at
  // the far end: scroll it into view, once, so the column (and so its menu) is there to open.
  const revealedProperty = useRef<string | null>(null);
  useEffect(() => {
    const id = recentAutofillRequest();
    const c = id ? visibleProps.findIndex((p) => p.id === id) : -1;
    const scroller = scrollerRef.current;
    if (c < frozen || !scroller || revealedProperty.current === id) return;
    const start = gutter + colOffsets[c]!;
    const end = gutter + colOffsets[c + 1]!;
    // The rows take a frame or two to grow by the new column; scrolling before they have would
    // stop short at the old edge.
    let frame = 0;
    let tries = 0;
    const scroll = () => {
      if (scroller.scrollWidth < end + ADD_COLUMN_WIDTH && ++tries < 30) {
        frame = requestAnimationFrame(scroll);
        return;
      }
      revealedProperty.current = id;
      const left = scroller.scrollLeft;
      scroller.scrollLeft += scrollToReveal({
        start,
        end,
        viewStart: left,
        viewEnd: left + scroller.clientWidth,
        padStart: gutter + colOffsets[frozen]!,
        padEnd: ADD_COLUMN_WIDTH + 8,
      });
    };
    frame = requestAnimationFrame(scroll);
    return () => cancelAnimationFrame(frame);
  }, [visibleProps, colOffsets, frozen, gutter]);

  /** The cell the keyboard was last on, if its row and column are still shown. */
  const lastResolved = (): Resolved | null => {
    const prev = lastSel.current;
    if (!prev) return null;
    const r = rowIndex.get(prev.section)?.get(prev.anchorRow);
    const c = colIndex.get(prev.anchorCol);
    if (r === undefined || c === undefined || (groups && collapsed.has(prev.section))) return null;
    const pos = { r, c };
    return { section: prev.section, anchor: pos, focus: pos, range: rangeOf(pos, pos) };
  };

  /**
   * Focus arrived on the grid from the keyboard, or an arrow was pressed with no cell active:
   * go back to the last cell (moving from it, for an arrow), or start at the first one.
   */
  const enterGrid = (key?: MoveKey) => {
    const last = lastResolved();
    if (last) {
      if (key) move(key, false, false, last);
      else {
        select(last.section, last.anchor);
        reveal(last.section, last.anchor);
      }
      return;
    }
    const first = sections.find((s) => s.rows.length && !(groups && collapsed.has(s.key)));
    if (!first || !visibleProps.length) return;
    select(first.key, { r: 0, c: 0 });
    reveal(first.key, { r: 0, c: 0 });
  };

  const neighbourSection = (section: string, direction: 1 | -1): GridSection | null => {
    if (!groups) return null;
    let at = sections.findIndex((s) => s.key === section) + direction;
    while (at >= 0 && at < sections.length) {
      const candidate = sections[at]!;
      if (!collapsed.has(candidate.key) && candidate.rows.length) return candidate;
      at += direction;
    }
    return null;
  };

  const move = (key: MoveKey, extend: boolean, jump: boolean, from?: Resolved | null) => {
    const current = from ?? resolved;
    if (!current) return;
    const count = sectionMap.get(current.section)?.rows.length ?? 0;
    const cols = visibleProps.length;
    if (extend) {
      const next = movePos(current.focus, key, count, cols, { jump });
      select(current.section, current.anchor, next);
      reveal(current.section, next);
      return;
    }
    const next = movePos(current.anchor, key, count, cols, { jump });
    const vertical = key === "ArrowDown" || key === "ArrowUp" || key === "Enter";
    if (vertical && !jump && next.r === current.anchor.r) {
      const other = neighbourSection(current.section, key === "ArrowUp" ? -1 : 1);
      if (other) {
        const pos = { r: key === "ArrowUp" ? other.rows.length - 1 : 0, c: next.c };
        select(other.key, pos);
        reveal(other.key, pos);
        return;
      }
    }
    select(current.section, next);
    reveal(current.section, next);
  };

  const startEdit = (initial: string | null) => {
    if (readOnly || !resolved) return;
    const property = visibleProps[resolved.anchor.c];
    const row = sectionMap.get(resolved.section)?.rows[resolved.anchor.r];
    if (!property || !row) return;
    if (propertyType(property.type).isComputed) return;
    if (initial !== null && !TYPE_TO_EDIT.has(property.type)) return;
    cancelEdit.current = false;
    select(resolved.section, resolved.anchor);
    setEditing({ rowId: row.id, colId: property.id, initial });
    reveal(resolved.section, resolved.anchor);
  };

  const finishEdit = (next: MoveKey | null) => {
    const from = resolved;
    setEditing(null);
    focusRoot();
    if (next && from) move(next, false, false, { ...from, focus: from.anchor });
  };

  const commitOpenEditor = () => {
    if (!editing) return;
    const node = cellNode(editing.rowId, editing.colId);
    const active = document.activeElement;
    if (node && active instanceof HTMLElement && node.contains(active)) active.blur();
  };

  const pushUndo = (entry: UndoEntry) => {
    if (
      !entry.restore.length &&
      !entry.created.length &&
      !entry.deleted?.length &&
      !entry.properties?.length &&
      !entry.renamed
    )
      return;
    undoStack.current.push(entry);
    if (undoStack.current.length > UNDO_LIMIT) undoStack.current.shift();
  };

  const undo = async () => {
    const entry = undoStack.current.pop();
    if (!entry || !database) return;
    if (entry.deleted?.length) return void rowActions.restore(entry.deleted);
    try {
      if (entry.restore.length) await store.writeCells(entry.restore);
      if (entry.created.length) await deleteRows(database.pageId, entry.created);
      for (const id of entry.properties ?? []) await apiDelete(`/api/properties/${id}`);
      if (entry.renamed)
        await apiPatch(`/api/properties/${entry.renamed.id}`, { name: entry.renamed.name });
      if (entry.properties?.length || entry.renamed) await store.refresh();
      else if (entry.created.length) await store.reloadRows();
      toast("Undone");
    } catch (e) {
      toast((e as Error).message || "That could not be undone", { tone: "error" });
    }
  };

  const write = async (updates: CellValues[], creates: Record<string, unknown>[] = []) => {
    const restore = inverseOf(updates, rowById);
    const result = await store.writeCells(updates, creates);
    pushUndo({ restore, created: result.created.map((r) => r.id) });
    return result;
  };

  const clearRange = async () => {
    if (readOnly || !resolved) return;
    const list = sectionMap.get(resolved.section)?.rows ?? [];
    const updates = planClear({
      range: resolved.range,
      rowIds: list.map((r) => r.id),
      properties: visibleProps,
    });
    if (!updates.length) return;
    try {
      await write(updates);
    } catch (e) {
      toast((e as Error).message || "Those cells could not be cleared", { tone: "error" });
    }
  };

  const copyCells = (): string[][] | null => {
    if (resolved) {
      return copyMatrix({
        range: resolved.range,
        rows: sectionMap.get(resolved.section)?.rows ?? [],
        properties: visibleProps,
        ctx: textCtx,
      });
    }
    return null;
  };

  const selectedRowsMatrix = () => {
    const list = [...rowById.values()].filter((r) => selected.has(r.id));
    return copyMatrix({
      range: { r0: 0, r1: list.length - 1, c0: 0, c1: visibleProps.length - 1 },
      rows: list,
      properties: visibleProps,
      ctx: textCtx,
    });
  };

  /** A row nobody has started yet: no title. Pasting from the title column fills these in. */
  const blankTitle = (row: RowDTO) =>
    !row.title.trim() && !(titleId && inlineToPlain(row.values[titleId]).trim());

  const pasteMatrix = async (pasted: string[][], at: Resolved | null = resolved) => {
    if (!at || readOnly || !database) return;
    const section = sectionMap.get(at.section);
    if (!section) return;
    const anchor = { r: at.range.r0, c: at.range.c0 };
    // Starting in the title column on rows nobody has started (a fresh table, the row "New"
    // just added) is adding records: a header line then lines columns up by name.
    const append =
      !section.hasMore &&
      anchor.c === (titleId ? colIndex.get(titleId) : -1) &&
      section.rows.slice(anchor.r, anchor.r + pasted.length).every(blankTitle);
    const fresh =
      append && !store.hasMore && !!rowsComplete?.() && [...rowById.values()].every(blankTitle);
    const columns = planColumns({
      matrix: pasted,
      anchorCol: anchor.c,
      visible: visibleProps,
      all: database.properties,
      append,
      fresh,
      ctx: textCtx,
    });
    const matrix = columns.body;
    if (!matrix.length) return;

    // Columns the table doesn't have yet become properties first, typed from what's in them.
    const made: PropertyDTO[] = [];
    const lane: (PropertyDTO | undefined)[] = columns.byName ? [] : [...visibleProps];
    try {
      // One request for all the new columns, so a wide sheet is as quick as a narrow one.
      const wanted = columns.targets.flatMap((target, j) =>
        isNewColumn(target) ? [{ j, target }] : [],
      );
      const { properties: created } = wanted.length
        ? await apiPost<{ properties: PropertyDTO[] }>(
            `/api/databases/${database.pageId}/properties`,
            { properties: wanted.map((w) => w.target) },
          )
        : { properties: [] };
      made.push(...created);
      for (const [j, target] of columns.targets.entries()) {
        const at = wanted.findIndex((w) => w.j === j);
        if (at >= 0) lane[anchor.c + j] = created[at];
        else lane[anchor.c + j] = (target as PropertyDTO | null) ?? undefined;
      }
    } catch (e) {
      for (const property of made)
        await apiDelete(`/api/properties/${property.id}`).catch(() => {});
      if (made.length) void store.refresh();
      toast((e as Error).message || "That paste could not add its columns", { tone: "error" });
      return;
    }

    const plan = planPaste({
      matrix,
      anchor,
      selection: columns.byName ? null : at.range,
      rowIds: section.rows.map((r) => r.id),
      properties: lane,
      ctx: textCtx,
      allowCreate: !section.hasMore,
      maxNewRows: PASTE_ROW_LIMIT,
      newRowValues: groupValues(section.key),
    });
    const truncated = section.hasMore && anchor.r + matrix.length > section.rows.length;
    if (!plan.updates.length && !plan.creates.length && !made.length) {
      toast("Nothing here can take that paste");
      return;
    }
    // A plain Number column that gets its first "45%" or "$12" by paste shows that way, as typing does.
    const adopt =
      rowsComplete?.() && !section.hasMore
        ? pastedNumberFormats(matrix, anchor.c, lane as PropertyDTO[], section.rows, plan)
        : [];
    const title = titleId ? database.properties.find((p) => p.id === titleId) : undefined;
    try {
      const restore = inverseOf(plan.updates, rowById);
      const { created } = await store.writeCells(plan.updates, plan.creates);
      let renamed: UndoEntry["renamed"];
      if (columns.titleName && title) {
        try {
          await apiPatch(`/api/properties/${title.id}`, { name: columns.titleName });
          renamed = { id: title.id, name: title.name };
        } catch {}
      }
      pushUndo({
        restore,
        created: created.map((r) => r.id),
        properties: made.map((p) => p.id),
        renamed,
      });
      const adopted: string[] = [];
      for (const { property, format } of adopt) {
        try {
          await apiPatch(`/api/properties/${property.id}`, { config: { format } });
          adopted.push(`${property.name} as ${NUMBER_FORMAT_NAMES[format] ?? "number"}`);
        } catch {}
      }
      if (adopted.length || made.length || renamed) void store.refresh();
      const lastRow =
        plan.range.r1 < section.rows.length
          ? section.rows[plan.range.r1]?.id
          : (created[created.length - 1]?.id ?? section.rows[section.rows.length - 1]?.id);
      const firstRow = section.rows[anchor.r]?.id ?? created[0]?.id;
      // By name, the pasted columns needn't sit side by side: the rows' titles stay selected.
      const lastCol = columns.byName ? titleId : lane[plan.range.c1]?.id;
      const firstCol = columns.byName ? titleId : lane[plan.range.c0]?.id;
      if (firstRow && lastRow && firstCol && lastCol)
        setSel({
          section: section.key,
          anchorRow: firstRow,
          anchorCol: firstCol,
          focusRow: lastRow,
          focusCol: lastCol,
        });
      const cells =
        plan.updates.reduce((n, u) => n + Object.keys(u.values).length, 0) +
        plan.creates.reduce((n, c) => n + Object.keys(c).length, 0);
      const notes = [
        created.length ? `${created.length} new ${created.length === 1 ? "row" : "rows"}` : "",
        made.length ? `${made.length} new ${made.length === 1 ? "property" : "properties"}` : "",
        plan.skipped ? `${plan.skipped} skipped` : "",
        truncated ? "load all rows to paste further" : "",
        adopted.length ? `showing ${adopted.join(", ")}` : "",
      ].filter(Boolean);
      toast(
        `Pasted ${cells} ${cells === 1 ? "cell" : "cells"}${notes.length ? ` · ${notes.join(" · ")}` : ""}`,
        {
          action: { label: "Undo", onClick: () => void undo() },
        },
      );
    } catch (e) {
      for (const property of made)
        await apiDelete(`/api/properties/${property.id}`).catch(() => {});
      if (made.length) void store.refresh();
      toast((e as Error).message || "That paste could not be saved", { tone: "error" });
    }
  };

  const toggleRow = (rowId: string, shift: boolean) => {
    const anchor = rowAnchor.current;
    setSelected((prev) => toggleRowSelection(allIds, prev, rowId, anchor, shift));
    rowAnchor.current = rowId;
    setSel(null);
    focusRoot();
  };

  const clearRows = () => {
    if (selectedRef.current.size) setSelected(new Set());
  };

  const deleteSelected = async () => {
    const ids = orderedSelection(allIds, selected);
    if (!ids.length || readOnly) return;
    if (await rowActions.remove(ids)) {
      setSelected(new Set());
      setSel(null);
      pushUndo({ restore: [], created: [], deleted: ids });
    }
  };

  const writeSelected = (patches: CellPatch[]) =>
    void write(patches).catch((e: Error) =>
      toast(e.message || "Those rows could not be updated", { tone: "error" }),
    );

  /**
   * Adds a row the way the person means it: it starts with whatever keeps it in this view
   * (the group it was added to, the values the filter asks for), lands where the view puts
   * it, and its title takes the caret as soon as it is on screen.
   */
  const createAndEdit = async (
    section: string,
    index?: number,
    extra?: Record<string, unknown>,
  ) => {
    if (readOnly || !database) return;
    const values = {
      ...valuesForFilter(
        store.localState.filter ?? view?.filter,
        database.properties,
        currentUserId,
      ),
      ...groupValues(section),
      ...extra,
    };
    const row = await store.createRow(values, groups ? undefined : index);
    if (!row) return;
    quickAddRow.current = row.id;
    pendingNew.current = { id: row.id, section };
    setPendingTick((n) => n + 1);
  };

  const addSubItem = (parentId: string, section: string) => {
    if (!parentProperty) return;
    setExpandedSubs((prev) => new Set(prev).add(parentId));
    void createAndEdit(section, undefined, { [parentProperty.id]: [parentId] });
  };

  const addBelow = (row: RowDTO, section: string) => {
    const at = rows.findIndex((r) => r.id === row.id);
    void createAndEdit(section, at < 0 ? undefined : at + 1);
  };

  useEffect(() => {
    const pending = pendingNew.current;
    if (!pending || !titleId) return;
    const titleCol = colIndex.get(titleId);
    const found = sections.find((s) => rowIndex.get(s.key)?.has(pending.id));
    if (found && titleCol !== undefined && !(groups && collapsed.has(found.key))) {
      pendingNew.current = null;
      const pos = { r: rowIndex.get(found.key)!.get(pending.id)!, c: titleCol };
      clearRows();
      cancelEdit.current = false;
      setSel({
        section: found.key,
        anchorRow: pending.id,
        anchorCol: titleId,
        focusRow: pending.id,
        focusCol: titleId,
      });
      setEditing({ rowId: pending.id, colId: titleId, initial: null });
      reveal(found.key, pos);
      return;
    }
    // Not on screen: past rows that are still to load, or outside the view's filter.
    const timer = setTimeout(() => {
      if (pendingNew.current?.id !== pending.id) return;
      pendingNew.current = null;
      const beyond = sectionMap.get(pending.section)?.hasMore;
      toast(
        beyond
          ? "New row added after the rows loaded so far"
          : "New row added, but this view’s filter hides it",
        { action: { label: "Open", onClick: () => openRow(pending.id) } },
      );
    }, 700);
    return () => clearTimeout(timer);
  }, [pendingTick, rowIndex]);

  const latest = useRef({
    commit: (_rowId: string, _propertyId: string, _value: unknown) => {},
    commitValues: (_rowId: string, _values: Record<string, unknown>) => {},
    endEdit: () => {},
    toggleRow,
    toggleSub,
    addBelow,
    openRow,
    selection: () => [] as string[],
    rowsChanged: (_ids: string[], _action: RowAction) => {},
    canMove: (_rowId: string, _dir: -1 | 1) => false as boolean,
    moveRow: (_rowId: string, _dir: -1 | 1) => {},
    menuClosed: () => {},
  });
  latest.current = {
    commit: (rowId, propertyId, value) => {
      if (cancelEdit.current) return;
      if (propertyId === titleId && rowId === quickAddRow.current) quickAddRow.current = null;
      void updateValue(rowId, propertyId, value);
    },
    commitValues: (rowId, values) => {
      if (cancelEdit.current) return;
      if (rowId === quickAddRow.current) quickAddRow.current = null;
      void write([{ pageId: rowId, values }]).catch((e: Error) =>
        toast(e.message || "That row could not be saved", { tone: "error" }),
      );
    },
    endEdit: () => {
      setEditing(null);
      focusRoot();
      setTimeout(() => {
        if (
          !rootRef.current?.contains(document.activeElement) ||
          isTextField(document.activeElement)
        )
          return;
        focusRoot();
      }, 0);
    },
    toggleRow,
    toggleSub,
    addBelow,
    openRow,
    selection: () => [...selected],
    rowsChanged: (ids, action) => {
      setSelected((prev) => {
        if (!ids.some((id) => prev.has(id))) return prev;
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      if (action === "delete") {
        pushUndo({ restore: [], created: [], deleted: ids });
        setSel(null);
      }
    },
    canMove: (rowId, dir) => {
      const list = sectionRows(rowId);
      const at = list.findIndex((r) => r.id === rowId);
      return at >= 0 && !!list[at + dir];
    },
    moveRow: (rowId, dir) => {
      const list = sectionRows(rowId);
      const over = list[list.findIndex((r) => r.id === rowId) + dir];
      if (over) void reorder(rowId, over.id);
    },
    // A menu opened from the keyboard hands focus back to the grid, unless what it ran
    // (a peek, a dialog, an editor) has taken focus somewhere else.
    menuClosed: () => {
      const active = document.activeElement;
      if (!active || active === document.body || inPopper(active)) focusRoot();
    },
  };
  const handlers = useMemo<GridHandlers>(
    () => ({
      commit: (rowId, propertyId, value) => latest.current.commit(rowId, propertyId, value),
      commitValues: (rowId, values) => latest.current.commitValues(rowId, values),
      quickAdd: (rowId) => !readOnly && rowId === quickAddRow.current,
      endEdit: () => latest.current.endEdit(),
      toggleRow: (rowId, shift) => latest.current.toggleRow(rowId, shift),
      toggleSub: (rowId) => latest.current.toggleSub(rowId),
      addBelow: readOnly ? undefined : (row, section) => latest.current.addBelow(row, section),
      openRow: (rowId) => latest.current.openRow(rowId),
      selection: () => latest.current.selection(),
      rowsChanged: (ids, action) => latest.current.rowsChanged(ids, action),
      canMove: (rowId, dir) => latest.current.canMove(rowId, dir),
      moveRow: (rowId, dir) => latest.current.moveRow(rowId, dir),
      menuClosed: () => latest.current.menuClosed(),
      measure: anyWrap ? measure : undefined,
      takeCaretX: () => {
        const x = caretX.current;
        caretX.current = null;
        return x;
      },
    }),
    [readOnly, anyWrap, measure],
  );

  useMarquee({
    rootRef,
    ready: !!database && !!view,
    enabled: true,
    startsAt: (target) => !!rootRef.current && !pressedOn(target, rootRef.current, NO_MARQUEE),
    hitTest: (rect) => {
      const body = bodyRef.current;
      if (!body) return [];
      const top = body.getBoundingClientRect().top;
      const { start, end } = spanInBand(offsets, rect.top - top, rect.bottom - top);
      const ids: string[] = [];
      for (let i = start; i < end; i++) {
        const item = items[i];
        if (item?.kind === "row") ids.push(item.key);
      }
      return ids;
    },
    selection: () => selectedRef.current,
    onChange: (next) => setSelected(next),
    onStart: () => {
      if (editing) {
        commitOpenEditor();
        setEditing(null);
      }
      setSel(null);
      focusRoot();
    },
    onCommit: () => {
      const first = allIds.find((id) => selectedRef.current.has(id));
      if (first) rowAnchor.current = first;
      focusRoot();
    },
    onEmptyClick: () => {
      clearRows();
      setSel(null);
    },
    scrollX: () => scrollerRef.current,
  });

  /** The cell being edited, as a one-cell range: a paste into its editor can start there. */
  const editingAt = (): Resolved | null => {
    if (!editing) return null;
    const c = colIndex.get(editing.colId);
    const section = sections.find((s) => rowIndex.get(s.key)?.has(editing.rowId));
    const r = section ? rowIndex.get(section.key)?.get(editing.rowId) : undefined;
    if (!section || r === undefined || c === undefined) return null;
    const pos = { r, c };
    return { section: section.key, anchor: pos, focus: pos, range: rangeOf(pos, pos) };
  };

  /** With no rows there is no cell to select, so a paste into the grid starts at the title. */
  const emptyAt = (): Resolved | null => {
    const c = titleId ? colIndex.get(titleId) : undefined;
    const section = sections[0];
    if (groups || rows.length || store.hasMore || c === undefined || !section) return null;
    const pos = { r: 0, c };
    return { section: section.key, anchor: pos, focus: pos, range: rangeOf(pos, pos) };
  };

  const clipboard = useRef({
    copy: (_e: ClipboardEvent, _cut: boolean) => {},
    paste: (_e: ClipboardEvent, _inField: boolean) => {},
  });
  clipboard.current = {
    copy: (e, cut) => {
      if (editing) return;
      const matrix = copyCells() ?? (selected.size ? selectedRowsMatrix() : null);
      if (!matrix?.length || !e.clipboardData) return;
      e.preventDefault();
      e.clipboardData.setData("text/plain", serialiseTSV(matrix));
      e.clipboardData.setData("text/html", serialiseHTML(matrix));
      if (cut && resolved) void clearRange();
    },
    paste: (e, inField) => {
      if (readOnly || !e.clipboardData || inField !== !!editing) return;
      const matrix = clipboardMatrix({
        text: e.clipboardData.getData("text/plain"),
        html: e.clipboardData.getData("text/html"),
      });
      if (!matrix.length) return;
      if (editing) {
        // A range, or a list of lines, pasted into a cell being edited fills cells and rows
        // from that cell as a spreadsheet does; a single value pastes into the editor.
        const at = editingAt();
        const type = at ? visibleProps[at.anchor.c]?.type : undefined;
        const wide = matrix.some((line) => line.length > 1);
        if (!at || !(wide || (matrix.length > 1 && type !== "text"))) return;
        e.preventDefault();
        const field = document.activeElement;
        cancelEdit.current = true;
        if (field instanceof HTMLElement) field.blur();
        cancelEdit.current = false;
        setEditing(null);
        focusRoot();
        void pasteMatrix(matrix, at);
        return;
      }
      const at = resolved ?? emptyAt();
      if (!at) return;
      e.preventDefault();
      void pasteMatrix(matrix, at);
    },
  };

  useEffect(() => {
    const owns = () => document.activeElement === rootRef.current;
    const onCopy = (e: ClipboardEvent) => owns() && clipboard.current.copy(e, false);
    const onCut = (e: ClipboardEvent) => owns() && clipboard.current.copy(e, true);
    const onPaste = (e: ClipboardEvent) => {
      const active = document.activeElement;
      if (active === rootRef.current) clipboard.current.paste(e, false);
      else if (isTextField(active) && rootRef.current?.contains(active))
        clipboard.current.paste(e, true);
    };
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (!target || rootRef.current?.contains(target) || inPopper(target)) return;
      if (target.closest("[role=toolbar], [role=status]")) return;
      setSel(null);
      if (!e.shiftKey && !e.metaKey && !e.ctrlKey && selectedRef.current.size)
        setSelected(new Set());
    };
    const onUp = () => {
      drag.current = null;
    };
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", onPaste);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("mouseup", onUp);
    return () => {
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCut);
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  // A CSV dropped on the table adds its rows, as "Import CSV" in the New menu does.
  const importFile = useRef<(file: File) => void>(() => {});
  importFile.current = (file) => {
    if (structureReadOnly || suggesting) return;
    void (async () => {
      try {
        const result = await importRows(store, await file.text(), textCtx);
        if (!result?.rows) {
          toast(`“${file.name}” has no rows to import`, { tone: "error" });
          return;
        }
        toast(importSummary(result), {
          action: {
            label: "Undo",
            onClick: () =>
              void result.undo().catch((e) =>
                toast((e as Error).message || "That import could not be undone", {
                  tone: "error",
                }),
              ),
          },
        });
      } catch (e) {
        toast((e as Error).message || `“${file.name}” could not be imported`, { tone: "error" });
      }
    })();
  };

  useEffect(() => {
    const root = rootRef.current;
    if (!root || structureReadOnly || suggesting) return;
    // Native listeners, so a table inside a page takes the file before the page's editor does.
    const carriesTable = (e: DragEvent) =>
      !!e.dataTransfer &&
      [...e.dataTransfer.items].some(
        (item) =>
          item.kind === "file" && (!item.type || isTableFile({ name: "", type: item.type })),
      );
    const onOver = (e: DragEvent) => {
      if (!carriesTable(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      setDropping(true);
    };
    const onLeave = (e: DragEvent) => {
      if (!root.contains(e.relatedTarget as Node | null)) setDropping(false);
    };
    const onDrop = (e: DragEvent) => {
      setDropping(false);
      const file = [...(e.dataTransfer?.files ?? [])].find(isTableFile);
      if (!file) return;
      e.preventDefault();
      e.stopPropagation();
      importFile.current(file);
    };
    root.addEventListener("dragover", onOver);
    root.addEventListener("dragleave", onLeave);
    root.addEventListener("drop", onDrop);
    return () => {
      root.removeEventListener("dragover", onOver);
      root.removeEventListener("dragleave", onLeave);
      root.removeEventListener("drop", onDrop);
    };
  }, [mounted, structureReadOnly, suggesting]);

  useEffect(() => {
    if (!selected.size) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key !== "Escape" ||
        isTextField(document.activeElement) ||
        inPopper(e.target as Element)
      )
        return;
      if (document.activeElement === rootRef.current && sel) return;
      setSelected(new Set());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected.size, sel]);

  useEffect(() => {
    setSel(null);
    setEditing(null);
    setSelected(new Set());
    undoStack.current = [];
  }, [view?.id]);

  useEffect(() => {
    setSelected((prev) => {
      if (!prev.size) return prev;
      const present = new Set(allIds);
      for (const id of prev)
        if (!present.has(id)) return new Set([...prev].filter((x) => present.has(x)));
      return prev;
    });
  }, [allIds]);

  useEffect(() => {
    if (store.loadingMore || store.loadMoreError || printing) return;
    for (let i = span.start; i < Math.min(items.length, span.end + 20); i++) {
      const item = items[i]!;
      if (item.kind !== "load") continue;
      if (groups) void store.loadMoreGroup(item.section);
      else void store.loadMore();
      return;
    }
  }, [span.start, span.end, items, store.loadingMore, store.loadMoreError, printing]);

  const onKeyDownCapture = (e: React.KeyboardEvent) => {
    if (!editing) return;
    const node = cellNode(editing.rowId, editing.colId);
    const target = e.target as HTMLElement;
    if (!node?.contains(target)) return;
    const field = isTextField(target) ? target : null;
    // While quick add shows what it read, the first Escape keeps the title as typed instead.
    if (e.key === "Escape" && target.closest("[data-quick-add-live]")) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (field) {
        cancelEdit.current = true;
        field.blur();
        cancelEdit.current = false;
      }
      finishEdit(null);
      return;
    }
    if (!field) return;
    const enter = e.key === "Enter" && !e.shiftKey && !(field instanceof HTMLTextAreaElement);
    if (enter || e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      // Enter on the last title of a list you are typing down adds the next row, as in a list.
      const section = resolved ? sectionMap.get(resolved.section) : undefined;
      const next =
        enter &&
        !readOnly &&
        editing.colId === titleId &&
        !!section &&
        !section.hasMore &&
        section.rows[section.rows.length - 1]?.id === editing.rowId &&
        !!field.value.trim();
      field.blur();
      finishEdit(e.key === "Tab" ? (e.shiftKey ? "ShiftTab" : "Tab") : null);
      if (next && section) void createAndEdit(section.key);
    }
  };

  /** Opens the row menu of the active cell, or of the first ticked row, from the keyboard. */
  const openRowMenu = (): boolean => {
    const firstPicked = allIds.find((id) => selected.has(id));
    const node = resolved
      ? cellNode(sel!.anchorRow, sel!.anchorCol)
      : firstPicked
        ? (rootRef.current?.querySelector<HTMLElement>(
            `[data-row-id="${CSS.escape(firstPicked)}"] [data-cell]`,
          ) ?? null)
        : null;
    if (!node) return false;
    openContextMenu(node);
    return true;
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (editing) return;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    // Row shortcuts also work from a gutter checkbox or the bulk bar, which keep focus.
    if (e.target !== rootRef.current) {
      const target = e.target as Element;
      if (!rootRef.current?.contains(target) || isTextField(target) || inPopper(target)) return;
      if (target.closest("[role=toolbar]") && !mod) return;
      if (mod && key === "a") {
        e.preventDefault();
        setSel(null);
        setSelected(new Set(allIds));
        focusRoot();
      } else if (!mod && selected.size && (e.key === "Backspace" || e.key === "Delete")) {
        e.preventDefault();
        void deleteSelected();
      }
      return;
    }
    if (e.key === "Escape") {
      if (resolved && !isSingleCell(resolved.range)) select(resolved.section, resolved.anchor);
      else if (resolved) setSel(null);
      else if (selected.size) setSelected(new Set());
      return;
    }
    if (mod && key === "z" && !e.shiftKey) {
      const top = undoStack.current[undoStack.current.length - 1];
      // Nothing of the grid's own to undo: the newest toast's Undo takes the shortcut instead.
      if (!top) return;
      // A delete's toast carries its own Undo, which also closes that toast.
      if (top.deleted?.length) {
        undoStack.current.pop();
        return;
      }
      e.preventDefault();
      void undo();
      return;
    }
    if (mod && key === "a") {
      e.preventDefault();
      setSel(null);
      setSelected(new Set(allIds));
      return;
    }
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      if (openRowMenu()) e.preventDefault();
      return;
    }
    // Ticked rows win over the active cell: Delete removes the rows (with an Undo).
    if (selected.size && !mod && (e.key === "Backspace" || e.key === "Delete")) {
      e.preventDefault();
      void deleteSelected();
      return;
    }
    const moveKey = moveKeyOf(e);
    if (!resolved) {
      if (moveKey && moveKey !== "Tab" && moveKey !== "ShiftTab" && !mod) {
        e.preventDefault();
        enterGrid(moveKey === "Enter" || moveKey === "ShiftEnter" ? undefined : moveKey);
      }
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !mod) {
      e.preventDefault();
      startEdit(null);
      return;
    }
    if (moveKey) {
      const count = sectionMap.get(resolved.section)?.rows.length ?? 0;
      const tab = moveKey === "Tab" || moveKey === "ShiftTab";
      // Tab past the last cell (or Shift+Tab before the first) leaves the grid instead of
      // sticking there, so the keyboard is never trapped in the table.
      if (
        tab &&
        samePos(movePos(resolved.anchor, moveKey, count, visibleProps.length), resolved.anchor)
      ) {
        if (rootRef.current && focusPast(rootRef.current, moveKey === "Tab")) e.preventDefault();
        return;
      }
      e.preventDefault();
      const extend = e.shiftKey && moveKey !== "ShiftTab" && moveKey !== "ShiftEnter";
      move(moveKey, extend, mod);
      return;
    }
    if (mod || e.altKey) return;
    if (e.key === " ") {
      e.preventDefault();
      const row = sectionMap.get(resolved.section)?.rows[resolved.anchor.r];
      const property = visibleProps[resolved.anchor.c];
      if (!row || !property) return;
      // Shift+Space ticks the row, as in a spreadsheet; Space presses a checkbox or button,
      // and opens the row anywhere else.
      if (e.shiftKey) {
        setSelected((prev) => toggleRowSelection(allIds, prev, row.id, rowAnchor.current, false));
        rowAnchor.current = row.id;
        setSel(null);
      } else if (CLICK_TOGGLES.has(property.type)) startEdit(null);
      else openRow(row.id);
      return;
    }
    if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      void clearRange();
      return;
    }
    if (isPrintableKey(e)) {
      e.preventDefault();
      startEdit(e.key);
    }
  };

  const cellFromEvent = (target: EventTarget | null) => {
    const node = (target as Element | null)?.closest?.<HTMLElement>("[data-cell]");
    if (!node || !rootRef.current?.contains(node)) return null;
    const { row, section, col } = node.dataset;
    if (!row || section === undefined || !col) return null;
    const r = rowIndex.get(section)?.get(row);
    const c = colIndex.get(col);
    if (r === undefined || c === undefined) return null;
    return { section, rowId: row, colId: col, pos: { r, c } };
  };

  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const hit = cellFromEvent(e.target);
    if (!hit) return;
    if (editing && editing.rowId === hit.rowId && editing.colId === hit.colId) return;
    const rowPick = e.metaKey || e.ctrlKey || (e.shiftKey && selected.size > 0 && !resolved);
    if (rowPick) {
      e.preventDefault();
      if (editing) {
        commitOpenEditor();
        setEditing(null);
      }
      focusRoot();
      toggleRow(hit.rowId, e.shiftKey);
      return;
    }
    clearRows();
    if (editing) {
      commitOpenEditor();
      setEditing(null);
    }
    const property = visibleProps[hit.pos.c];
    if (!property || !CLICK_TOGGLES.has(property.type)) e.preventDefault();
    focusRoot();
    const same =
      !!resolved &&
      !e.shiftKey &&
      resolved.section === hit.section &&
      isSingleCell(resolved.range) &&
      resolved.anchor.r === hit.pos.r &&
      resolved.anchor.c === hit.pos.c;
    const firstClick =
      !e.shiftKey &&
      !!property &&
      (OPEN_ON_CLICK.has(property.type) ||
        (property.type === "title" && onTitleText(e.target, e.clientX)));
    pendingEdit.current = (same || firstClick) && !!property && !CLICK_TOGGLES.has(property.type);
    caretX.current = property?.type === "title" ? e.clientX : null;
    if (e.shiftKey && resolved && resolved.section === hit.section)
      select(hit.section, resolved.anchor, hit.pos);
    else select(hit.section, hit.pos);
    drag.current = { section: hit.section };
  };

  const onMouseOver = (e: React.MouseEvent) => {
    if (!drag.current || !(e.buttons & 1) || !resolved) return;
    const hit = cellFromEvent(e.target);
    if (!hit || hit.section !== drag.current.section || hit.section !== resolved.section) return;
    if (hit.pos.r === resolved.focus.r && hit.pos.c === resolved.focus.c) return;
    pendingEdit.current = false;
    select(hit.section, resolved.anchor, hit.pos);
  };

  const onMouseUp = () => {
    if (!pendingEdit.current) return;
    pendingEdit.current = false;
    startEdit(null);
  };

  const onBlur = (e: React.FocusEvent) => {
    if (!editing) return;
    const next = e.relatedTarget as Element | null;
    const node = cellNode(editing.rowId, editing.colId);
    if (next && (node?.contains(next) || inPopper(next))) return;
    if (node?.querySelector("[aria-expanded=true]")) return;
    if (next === rootRef.current) return;
    setEditing(null);
  };

  const sortable =
    !structureReadOnly &&
    !suggesting &&
    !(view?.sorts.length ?? 0) &&
    !editing &&
    // Nested rows can't be dragged into a manual order of their own.
    !(subSettings && subNested);

  /** Moves `activeId` to where `overId` is, in the manual order of its group or table. */
  const reorder = async (activeId: string, overId: string) => {
    if (!database || !view || overId === activeId) return;
    const group = groups?.find((g) => (g.rows ?? []).some((r) => r.id === activeId));
    const list = groups ? (group?.rows ?? []) : rows;
    const from = list.findIndex((r) => r.id === activeId);
    const to = list.findIndex((r) => r.id === overId);
    if (from < 0 || to < 0) return;
    try {
      await apiPost("/api/rows/reorder", {
        databaseId: database.pageId,
        pageId: activeId,
        beforeId: from < to ? (list[to + 1]?.id ?? null) : overId,
        afterId: from < to ? overId : (list[to - 1]?.id ?? null),
        groupKey: group?.key ?? null,
        viewId: view.id,
      });
    } catch (e) {
      toast((e as Error).message || "The row could not be moved", { tone: "error" });
      return;
    }
    await store.reloadRows();
  };

  const onDragEnd = async (event: DragEndEvent) => {
    setDragging(null);
    const overId = event.over?.id ? String(event.over.id) : null;
    if (overId) await reorder(String(event.active.id), overId);
  };

  if (!database || !view) return null;

  const statusGroups =
    database.properties.find((p) => p.id === view.group?.propertyId)?.type === "status";

  const stateFor = (item: Extract<GridItem, { kind: "row" }>): RowState => {
    const r = resolved;
    const editingHere = editing?.rowId === item.key ? (colIndex.get(editing.colId) ?? -1) : -1;
    if ((!r || r.section !== item.section) && editingHere < 0) return EMPTY_ROW_STATE;
    const inRows =
      !!r && r.section === item.section && item.index >= r.range.r0 && item.index <= r.range.r1;
    if (!inRows && editingHere < 0) return EMPTY_ROW_STATE;
    const single = !r || isSingleCell(r.range);
    return {
      activeCol: r && item.index === r.anchor.r && r.section === item.section ? r.anchor.c : -1,
      rangeC0: inRows && !single ? r!.range.c0 : -1,
      rangeC1: inRows && !single ? r!.range.c1 : -1,
      editingCol: editingHere,
      editInitial: editingHere >= 0 ? (editing?.initial ?? null) : null,
    };
  };

  const colorRules = view.options.colorRules;
  const colorProps = new Map(database.properties.map((p) => [p.id, p]));
  const colorsOf = (row: RowDTO) => {
    if (!colorRules?.length) return null;
    const hit = colorCache.get(row);
    if (hit && hit.rules === colorRules && hit.props === database.properties) return hit.colors;
    const colors = rowColors(row, colorRules, colorProps);
    colorCache.set(row, { rules: colorRules, props: database.properties, colors });
    return colors;
  };

  const renderItem = (item: GridItem) => {
    switch (item.kind) {
      case "row":
        return (
          <TableRow
            key={item.key}
            colors={colorsOf(item.row)}
            nest={nested.meta.get(item.row.id)}
            toggleOnTitle={subSettings?.toggleOnTitle}
            row={item.row}
            section={item.section}
            layout={layout}
            state={stateFor(item)}
            selected={selected.has(item.key)}
            sortable={sortable}
            readOnly={readOnly}
            handlers={handlers}
          />
        );
      case "group":
        return (
          <GroupHeader
            key={item.key}
            group={item.group}
            status={statusGroups}
            collapsed={item.collapsed}
            readOnly={readOnly}
            onToggle={() => {
              const next = new Set(collapsed);
              if (next.has(item.group.key)) next.delete(item.group.key);
              else next.add(item.group.key);
              setCollapsedLocal(next);
              if (!readOnly && view.group)
                updateView({ group: { ...view.group, collapsed: [...next] } });
            }}
            onCreate={() => void createAndEdit(item.group.key)}
          />
        );
      case "subnew":
        return (
          <div
            key={item.key}
            className="flex h-[33px] border-b border-[var(--border)] [--row-tint:transparent]"
          >
            <div className={gutterClass} style={gutterStyle} />
            <div
              className="sticky flex h-full min-w-0 items-center"
              style={{ left: "var(--table-gutter, 64px)", paddingLeft: item.depth * 24 + 8 }}
            >
              <button
                type="button"
                className={cn(newRowClass, "h-full shrink-0 gap-2 pr-3")}
                onClick={() => addSubItem(item.parentId, item.section)}
              >
                <Plus size={14} aria-hidden /> New sub-item
              </button>
            </div>
          </div>
        );
      case "load":
        return (
          <div
            key={item.key}
            className="flex h-[33px] border-b border-[var(--border)] [--row-tint:transparent]"
          >
            <div className={gutterClass} style={gutterStyle} />
            <div className="sticky" style={{ left: "var(--table-gutter, 64px)" }}>
              <LoadMore
                onLoad={() => (groups ? store.loadMoreGroup(item.section) : store.loadMore())}
                loading={store.loadingMore}
                failed={!!store.loadMoreError}
                className="h-full w-max"
              />
            </div>
          </div>
        );
      case "new":
        return (
          <div
            key={item.key}
            className="flex h-[33px] border-b border-[var(--border)] [--row-tint:transparent]"
          >
            <div className={gutterClass} style={gutterStyle} />
            <div
              className="sticky flex h-full min-w-0 items-center gap-1"
              style={{ left: "var(--table-gutter, 64px)" }}
            >
              <button
                type="button"
                // Icon and label line up with the page icons and titles of the rows above.
                className={cn(newRowClass, "h-full shrink-0 gap-2 pr-3")}
                onClick={() => void createAndEdit(item.section)}
              >
                <Plus size={14} aria-hidden /> New
              </button>
              {/* A grouped table's rows would land outside the group they were described in. */}
              {describable ? (
                <DescribeRowsInput
                  store={store}
                  className="h-[27px] w-[min(380px,calc(100vw-180px))]"
                />
              ) : null}
            </div>
            {!describable &&
            !rows.length &&
            !groups &&
            !store.hasMore &&
            // Only once the rows are known: while they load, "empty" would be a guess.
            !store.loading &&
            !!store.result &&
            store.resultViewId === view?.id ? (
              // An empty table takes a paste anywhere in it (see `emptyAt`).
              <span className="flex items-center text-[13px] text-[var(--text-tertiary)] [@media(pointer:coarse)]:hidden">
                or paste rows from a spreadsheet
              </span>
            ) : null}
          </div>
        );
    }
  };

  const total = offsets[items.length] ?? 0;
  const top = offsets[span.start] ?? 0;
  const bottom = total - (offsets[span.end] ?? total);
  const visible = items.slice(span.start, span.end);
  const selectedIds = selected.size ? orderedSelection(allIds, selected) : [];

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis]}
      onDragStart={(e: DragStartEvent) => setDragging(rowById.get(String(e.active.id)) ?? null)}
      onDragEnd={onDragEnd}
      onDragCancel={() => setDragging(null)}
      accessibility={{ screenReaderInstructions: DRAG_INSTRUCTIONS }}
    >
      <div
        ref={rootRef}
        data-hang={hang || undefined}
        data-selecting={selected.size ? "" : undefined}
        className={cn(
          "group/table relative w-full [--table-gutter:64px] max-sm:[--table-gutter:0px] max-sm:[&_[data-gutter]>*]:hidden",
          // The active cell's own ring shows where the keyboard is; with no cell active (rows
          // ticked, or after Escape) the grid's own ring does, outside its sticky cells.
          resolved && !dropping && "outline-none",
          dropping && "rounded-[4px] outline outline-2 outline-offset-2 outline-[var(--accent)]",
          hang &&
            "md:ml-[calc(min(64px,var(--editor-gutter))*-1)] md:w-[calc(100%_+_min(64px,var(--editor-gutter)))]",
        )}
        role="grid"
        aria-label={database.title || "Untitled"}
        aria-rowcount={store.total}
        aria-colcount={visibleProps.length}
        aria-multiselectable
        aria-activedescendant={
          sel && resolved && !editing ? cellDomId(gridId, sel.anchorRow, sel.anchorCol) : undefined
        }
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the grid is a composite widget that owns keyboard focus
        tabIndex={0}
        onFocus={(e) => {
          // Arriving from outside by keyboard lands on a cell, as in a spreadsheet.
          if (e.target !== e.currentTarget || sel || editing || selected.size) return;
          const from = e.relatedTarget as Node | null;
          if (from && e.currentTarget.contains(from)) return;
          if (e.currentTarget.matches(":focus-visible")) enterGrid();
        }}
        onContextMenu={(e) => {
          // The menu key or Shift+F10 on the grid opens the active row's menu.
          if (e.target !== e.currentTarget) return;
          if (openRowMenu()) e.preventDefault();
        }}
        onKeyDownCapture={onKeyDownCapture}
        onKeyDown={onKeyDown}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseOver}
        onMouseUp={onMouseUp}
        onDoubleClick={(e) => {
          const hit = cellFromEvent(e.target);
          const type = hit ? visibleProps[hit.pos.c]?.type : undefined;
          if (!editing && type && !CLICK_TOGGLES.has(type)) startEdit(null);
        }}
        onBlur={onBlur}
      >
        <TableHeader
          stickyTop={stickyTop}
          ref={headerRef}
          store={store}
          layout={layout}
          allSelected={selected.size > 0 && selected.size === allIds.length}
          someSelected={selected.size > 0}
          onSelectAll={(on) => {
            setSel(null);
            setSelected(on ? new Set(allIds) : new Set());
          }}
          onWheelX={(dx) => {
            if (scrollerRef.current) scrollerRef.current.scrollLeft += dx;
          }}
          bar={
            <BulkActionBar
              ids={selectedIds}
              rowById={(id) => rowById.get(id)}
              visible={visibleProps}
              properties={editableOrder}
              readOnly={readOnly}
              onWrite={writeSelected}
              onRemoved={(ids, action) => {
                if (action === "delete") pushUndo({ restore: [], created: [], deleted: ids });
                setSelected(new Set());
                setSel(null);
              }}
              onClear={() => setSelected(new Set())}
              onSelectAll={() => setSelected(new Set(allIds))}
              className={cn(
                "absolute left-0 z-30 max-w-[calc(100%-8px)] md:group-data-[hang]/table:left-[64px] md:group-data-[hang]/table:max-w-[calc(100%-72px)]",
                stuck ? "top-px" : "bottom-full mb-1",
              )}
            />
          }
        />
        <div
          ref={scrollerRef}
          data-collab-scroller=""
          className="easel-scroll w-full overflow-x-auto overflow-y-hidden"
        >
          <div className="min-w-max">
            <div ref={bodyRef} className="relative">
              <SortableContext
                items={allIds}
                strategy={verticalListSortingStrategy}
                disabled={!sortable}
              >
                {top ? <div style={{ height: top }} /> : null}
                {visible.map(renderItem)}
                {bottom ? <div style={{ height: bottom }} /> : null}
              </SortableContext>
            </div>
            {!groups ? (
              <FooterRow store={store} layout={layout} rows={rows} aggregations={aggregations} />
            ) : null}
          </div>
        </div>
      </div>
      <DragOverlay dropAnimation={dragDropAnimation()}>
        {dragging ? (
          <div className="flex items-center gap-2 rounded-[6px] bg-[var(--bg-primary)] px-2 py-1 text-[14px] shadow-[var(--shadow-popover)]">
            <GripVertical size={14} className="text-[var(--text-tertiary)]" />
            <span className="truncate">{dragging.title || "Untitled"}</span>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function GroupHeader({
  group,
  status,
  collapsed,
  readOnly,
  onToggle,
  onCreate,
}: {
  group: GroupResult;
  status: boolean;
  collapsed: boolean;
  readOnly: boolean;
  onToggle: () => void;
  onCreate: () => void;
}) {
  return (
    <div
      className="group/grp flex items-end border-b border-[var(--border)] [--row-tint:transparent]"
      style={{ height: GROUP_HEIGHT }}
    >
      <div
        className={cn(gutterClass, "flex items-end justify-end self-stretch pr-1")}
        style={gutterStyle}
        data-gutter
      >
        <span className="flex h-[36px] items-center md:group-data-[hang]/table:mb-px">
          <button
            type="button"
            className="easel-hover easel-press flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--bg-active)]"
            onClick={onToggle}
            aria-expanded={!collapsed}
            aria-label={collapsed ? `Expand ${group.label}` : `Collapse ${group.label}`}
          >
            {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
          </button>
        </span>
      </div>
      <div
        className="sticky flex h-[36px] items-center gap-1.5 pl-[2px] pr-2"
        style={{ left: "var(--table-gutter, 64px)" }}
      >
        <GroupLabel label={group.label} color={group.color} status={status} />
        <GroupCount count={group.count} />
        {!readOnly ? (
          <Tooltip label="New row in this group">
            <button
              type="button"
              className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] opacity-0 transition-[opacity,color,background-color] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 active:bg-[var(--bg-active)] group-hover/grp:opacity-100 group-focus-within/grp:opacity-100 [@media(pointer:coarse)]:opacity-100"
              onClick={onCreate}
              aria-label={`New row in ${group.label}`}
            >
              <Plus size={14} />
            </button>
          </Tooltip>
        ) : null}
      </div>
    </div>
  );
}

function FooterRow({
  store,
  layout,
  rows,
  aggregations,
}: {
  store: DatabaseStore;
  layout: ColumnLayout;
  rows: RowDTO[];
  aggregations: Record<string, unknown>;
}) {
  const { view, updateView } = store;
  const configured = view?.options.aggregations ?? {};
  const { properties, widths, lefts, frozen, win } = layout;
  const values = useMemo(() => {
    const out = new Map<string, unknown>();
    for (const property of properties) {
      const agg = (configured[property.id] ?? "none") as AggregationId;
      if (agg === "none") continue;
      out.set(property.id, aggregations[property.id] ?? aggregateRows(rows, property, agg));
    }
    return out;
  }, [properties, configured, aggregations, rows]);

  const cell = (i: number) => {
    const property = properties[i]!;
    const agg = (configured[property.id] ?? "none") as AggregationId;
    const core = propertyType(property.type);
    return (
      <div
        key={property.id}
        data-col={property.id}
        className={cn(
          "group/calc flex h-[33px] shrink-0 items-center justify-end px-1",
          i < frozen && "z-[5] bg-[var(--bg-primary)]",
        )}
        style={{ width: widths[i], ...(i < frozen ? stickyStyle(lefts[i]!) : {}) }}
      >
        <Menu>
          <MenuTrigger asChild>
            <button
              type="button"
              className="flex h-6 min-w-0 max-w-full items-center gap-1 rounded-[6px] px-1.5 text-[12px] text-[var(--text-tertiary)] opacity-0 transition-[opacity,color,background-color] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover/calc:opacity-100 group-focus-within/calc:opacity-100 data-[has-value=true]:opacity-100 data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100"
              data-has-value={agg !== "none"}
            >
              {agg === "none" ? (
                <>
                  Calculate <ChevronDown size={14} aria-hidden />
                </>
              ) : (
                <>
                  <span className="shrink-0 text-[var(--text-secondary)]">
                    {aggregationShortLabel[agg] ?? agg}
                  </span>
                  <span className="truncate font-medium tabular-nums text-[var(--text-primary)]">
                    {formatAggregation(agg, values.get(property.id), property)}
                  </span>
                </>
              )}
            </button>
          </MenuTrigger>
          <MenuContent align="end">
            <MenuLabel>Calculate</MenuLabel>
            <MenuRadioGroup
              value={agg}
              onValueChange={(a) =>
                updateView({
                  options: { aggregations: { ...configured, [property.id]: a as AggregationId } },
                })
              }
            >
              {core.aggregations.map((a) => (
                <MenuRadioItem key={a} value={a}>
                  {a === "none" ? "None" : (aggregationShortLabel[a] ?? a)}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuContent>
        </Menu>
      </div>
    );
  };

  const cells = [];
  for (let i = 0; i < frozen; i++) cells.push(cell(i));
  if (win.before)
    cells.push(<div key="before" className="shrink-0" style={{ width: win.before }} />);
  for (let i = win.start; i < win.end; i++) cells.push(cell(i));
  if (win.after) cells.push(<div key="after" className="shrink-0" style={{ width: win.after }} />);

  return (
    <div className="flex items-stretch [--row-tint:transparent]">
      <div className={gutterClass} style={gutterStyle} />
      {cells}
      <div className="shrink-0" style={{ width: ADD_COLUMN_WIDTH }} />
    </div>
  );
}

function useGutterWidth(): number {
  const [narrow, setNarrow] = useState(
    () => typeof window !== "undefined" && window.matchMedia(NARROW_TABLE_QUERY).matches,
  );
  useEffect(() => {
    const query = window.matchMedia(NARROW_TABLE_QUERY);
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return narrow ? 0 : GUTTER_WIDTH;
}
