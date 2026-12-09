"use client";

import { clearCursor, patchCursor } from "@/collab/cursor";
import { PointerCursors } from "@/collab/pointer-cursors";
import { useRowArrival } from "@/database/ai-activity";
import { cn } from "@/lib/cn";
import { chipVar } from "@/lib/colors";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { useConfirm } from "@/ui/confirm";
import { Icon } from "@/ui/icon";
import {
  ArrowDown,
  ChevronDown,
  ChevronRight,
  Copy,
  CopyPlus,
  GripVertical,
  Lock,
  Maximize2,
  Plus,
  SquareSlash,
  Trash2,
  X,
} from "@/ui/icons";
import { Checkbox } from "@/ui/inputs";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@/ui/menu";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { BaseCursor, Room } from "../../collab";
import { parseTsv, toTsv } from "../../csv";
import type { BaseField, BaseTable, RecordDTO, ViewConfig } from "../../types";
import { COMPUTED_TYPES, ROW_HEIGHTS } from "../../types";
import { formatDateValue } from "../../values";
import { basePatch } from "../api";
import { CellView } from "../cell-view";
import { useBase } from "../context";
import { FIELD_META } from "../meta";
import type { RecordActions } from "../mutations";
import { RestrictRecordsDialog } from "../record-access";
import { recordColor } from "../record-color";
import type { RecordWindow } from "../records";
import { SuggestedRecordCell, lockedFor } from "../suggestions";
import { CellEditor, type EditorExit, INLINE_TYPES, POPOVER_TYPES } from "./cell-editor";
import { emptyValue, missingOptions, pastedValue, rangeToRows, writable } from "./clipboard";
import { AGGREGATE_LABELS, GridFooter, formatAggregate } from "./footer";
import { GridHeader } from "./header";
import {
  ADD_COL_W,
  ADD_ROW_H,
  FOOTER_H,
  GROUP_H,
  GUTTER,
  HEADER_H,
  type Item,
  buildItems,
  columnLefts,
  groupKey,
  widthOf,
} from "./layout";

type Cell = { row: number; col: number };
export type RowSelection = { all: boolean; ids: Set<number>; except: Set<number> };
export const emptySelection = (): RowSelection => ({
  all: false,
  ids: new Set(),
  except: new Set(),
});

const isSelected = (sel: RowSelection, id: number) =>
  sel.all ? !sel.except.has(id) : sel.ids.has(id);

export type GridProps = {
  tableId: string;
  viewId: string;
  table: BaseTable;
  fields: BaseField[];
  allFields: BaseField[];
  config: ViewConfig;
  onConfig: (patch: Partial<ViewConfig>) => void;
  win: RecordWindow;
  actions: RecordActions;
  selection: RowSelection;
  onSelection: (s: RowSelection) => void;
  onOpenRecord: (id: number) => void;
  onPressButton: (record: RecordDTO, field: BaseField) => void;
  room: Room<BaseCursor>;
  editingRef: React.MutableRefObject<{ recordId: number; fieldId: string } | null>;
};

export function Grid(props: GridProps) {
  const { fields, config, win, actions, selection, onSelection, tableId } = props;
  const { canEdit, canManage, members, memberById, baseId, setSchema, bundle, suggesting } =
    useBase();
  const { toast } = useToast();
  useSyncExternalStore(win.subscribe, win.getVersion, win.getVersion);
  win.groupAggregates = config.aggregates;
  const total = win.total ?? 0;
  const rowHeight = ROW_HEIGHTS[config.rowHeight ?? "short"];
  const wrap = (config.rowHeight ?? "short") !== "short";
  const scrollRef = useRef<HTMLDivElement>(null);
  // Ends the cell drag or marquee in progress: its timer and window listeners go with it.
  const dragStop = useRef<(() => void) | null>(null);
  useEffect(() => () => dragStop.current?.(), []);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [active, setActive] = useState<Cell | null>(null);
  const [anchor, setAnchor] = useState<Cell | null>(null);
  /** The open cell edit, and the record it belongs to: that record, not a row index, is the edit's home. */
  const [editing, setEditing] = useState<{ initial: string | null; recordId: number } | null>(null);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(
    null,
  );
  const [menu, setMenu] = useState<{ x: number; y: number; row: number } | null>(null);
  const [restricting, setRestricting] = useState<number[] | null>(null);
  /** Where dragged rows would land: before the row at this index (`total` is the end). */
  const [dropAt, setDropAt] = useState<number | null>(null);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewportW, setViewportW] = useState(1200);

  const widths = useMemo(
    () =>
      fields.map((f, i) => {
        const w = widthOf(f, config, i === 0);
        // The first column stays put while the rest scroll, so on a narrow screen it is kept
        // to under half of it; otherwise there is no room left to see another column.
        return i === 0 && viewportW < 560 ? Math.min(w, Math.max(120, viewportW * 0.44)) : w;
      }),
    [fields, config, viewportW],
  );
  const lefts = useMemo(() => columnLefts(widths), [widths]);
  const contentWidth =
    (lefts[fields.length - 1] ?? GUTTER) + (widths[fields.length - 1] ?? 0) + ADD_COL_W;
  const totalWidth = Math.max(contentWidth, viewportW);

  const items = useMemo(
    () => buildItems(total, props.config.groupBy ? win.groups : null, collapsed, canEdit),
    [total, win.groups, collapsed, props.config.groupBy, win.version, canEdit],
  );
  const count = items ? items.length : total + (canEdit ? 1 : 0);
  const itemAt = useCallback(
    (i: number): Item =>
      items ? items[i]! : i < total ? { kind: "row", index: i } : { kind: "add" },
    [items, total],
  );
  const rowItemIndex = useCallback(
    (row: number) => (items ? items.findIndex((it) => it.kind === "row" && it.index === row) : row),
    [items],
  );

  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => {
      const it = itemAt(i);
      return it.kind === "group" ? GROUP_H : it.kind === "add" ? ADD_ROW_H : rowHeight;
    },
    overscan: 12,
    paddingStart: HEADER_H,
    paddingEnd: FOOTER_H + 40,
  });
  useEffect(() => virtualizer.measure(), [rowHeight, items, virtualizer]);
  const virtualRows = virtualizer.getVirtualItems();

  // Fetch the pages the viewport needs.
  const first = virtualRows[0]?.index ?? 0;
  const last = virtualRows[virtualRows.length - 1]?.index ?? 0;
  useEffect(() => {
    let lo = Number.POSITIVE_INFINITY;
    let hi = -1;
    for (let i = first; i <= last; i++) {
      const it = itemAt(i);
      if (it.kind === "row") {
        lo = Math.min(lo, it.index);
        hi = Math.max(hi, it.index);
      }
    }
    if (hi >= 0) win.ensure(lo, hi + 1);
    else if (!win.loaded()) win.load(0);
  }, [first, last, itemAt, win]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewportW(el.clientWidth));
    ro.observe(el);
    setViewportW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // Columns outside the viewport are skipped when there are many.
  const [colStart, colEnd] = useMemo(() => {
    if (fields.length <= 25) return [1, fields.length];
    const from = scrollLeft - 400;
    const to = scrollLeft + viewportW + 400;
    let s = 1;
    while (s < fields.length - 1 && lefts[s]! + widths[s]! < from) s++;
    let e = s;
    while (e < fields.length && lefts[e]! < to) e++;
    return [s, Math.max(e, s + 1)];
  }, [fields.length, scrollLeft, viewportW, lefts, widths]);

  // ---- selection helpers
  const range = useMemo(() => {
    if (!active) return null;
    const a = anchor ?? active;
    return {
      r0: Math.min(a.row, active.row),
      r1: Math.max(a.row, active.row),
      c0: Math.min(a.col, active.col),
      c1: Math.max(a.col, active.col),
    };
  }, [active, anchor]);

  // An edit follows its record. A remote delete or reorder can move that record to another
  // index: the row the edit is on follows it, so the typed text stays with the record. Only a
  // record that is no longer in the loaded window ends the edit.
  const editIndex = editing ? win.indexOf(editing.recordId) : -1;
  useEffect(() => {
    if (!editing) return;
    if (editIndex < 0) {
      setEditing(null);
      return;
    }
    setActive((cur) => (cur && cur.row !== editIndex ? { ...cur, row: editIndex } : cur));
  }, [editing, editIndex]);
  const activeRow = editing && editIndex >= 0 ? editIndex : (active?.row ?? null);
  const activeRecord = activeRow !== null ? win.at(activeRow) : undefined;
  /** Pointers and presence are scoped to one table and view. */
  const place = `${tableId}:${props.viewId}`;
  const activeField = active ? fields[active.col] : undefined;
  props.editingRef.current =
    editing && activeRecord && activeField
      ? { recordId: activeRecord.id, fieldId: activeField.id }
      : null;

  // Share where we are with the room: table and view, the selected cell, selected rows.
  useEffect(() => {
    patchCursor(props.room, {
      tableId,
      viewId: place,
      cell:
        activeRecord && activeField
          ? { rowId: String(activeRecord.id), fieldId: activeField.id }
          : undefined,
      rows: selection.all
        ? undefined
        : selection.ids.size
          ? [...selection.ids].slice(0, 200).map(String)
          : undefined,
      editing: editing ? true : undefined,
    });
    // `props.room` is a new object whenever anyone's presence changes, our own pointer
    // included. Keyed on that, the cleanup below would clear the cursor on every move and
    // take the pointer position with it; `setCursor` is the room's stable identity.
  }, [activeRecord?.id, activeField?.id, editing, selection, props.room.setCursor, tableId, place]);
  const roomRef = useRef(props.room);
  roomRef.current = props.room;
  useEffect(() => () => clearCursor(roomRef.current), [props.room.setCursor]);

  const scrollToCell = useCallback(
    (cell: Cell) => {
      const el = scrollRef.current;
      if (!el) return;
      const idx = rowItemIndex(cell.row);
      if (idx >= 0) virtualizer.scrollToIndex(idx, { align: "auto" });
      if (cell.col > 0) {
        const left = lefts[cell.col]!;
        const right = left + widths[cell.col]!;
        const frozenRight = GUTTER + widths[0]!;
        if (left - el.scrollLeft < frozenRight) el.scrollLeft = left - frozenRight;
        else if (right - el.scrollLeft > el.clientWidth) el.scrollLeft = right - el.clientWidth;
      }
    },
    [rowItemIndex, virtualizer, lefts, widths],
  );

  const moveTo = useCallback(
    (cell: Cell, extend = false) => {
      const row = Math.max(0, Math.min(total - 1, cell.row));
      const col = Math.max(0, Math.min(fields.length - 1, cell.col));
      const next = { row, col };
      setActive(next);
      if (!extend) setAnchor(null);
      else if (!anchor) setAnchor(active);
      scrollToCell(next);
    },
    [total, fields.length, anchor, active, scrollToCell],
  );

  const commit = useCallback(
    (record: RecordDTO, field: BaseField, value: unknown) => {
      void actions.setCells([{ id: record.id, cells: { [field.id]: value } }]);
    },
    [actions],
  );

  /** A typed value goes to the record the edit started on, never to a record that moved into its row. */
  const commitFromRow = useCallback(
    (record: RecordDTO, field: BaseField, value: unknown) => {
      if (editing && record.id !== editing.recordId) return;
      commit(record, field, value);
    },
    [commit, editing],
  );

  const exitEditor = useCallback(
    (how: EditorExit) => {
      setEditing(null);
      scrollRef.current?.focus({ preventScroll: true });
      if (!active) return;
      if (how === "down") moveTo({ row: active.row + 1, col: active.col });
      if (how === "up") moveTo({ row: active.row - 1, col: active.col });
      if (how === "right") moveTo({ row: active.row, col: active.col + 1 });
      if (how === "left") moveTo({ row: active.row, col: active.col - 1 });
    },
    [active, moveTo],
  );

  const startEdit = useCallback(
    (initial: string | null) => {
      if (!canEdit || !activeRecord || !activeField) return;
      // Restricted to other people: read it, comment, or switch to Suggesting.
      if (lockedFor(activeRecord) && !suggesting) {
        toast("Only the people added to this record can edit it. Suggest a change instead");
        return;
      }
      if (activeField.type === "checkbox") {
        commit(activeRecord, activeField, !activeRecord.cells[activeField.id]);
        return;
      }
      if (activeField.type === "button") {
        props.onPressButton(activeRecord, activeField);
        return;
      }
      if (COMPUTED_TYPES.has(activeField.type) || activeField.type === "rating") return;
      if (
        initial !== null &&
        !INLINE_TYPES.has(activeField.type) &&
        activeField.type !== "long_text"
      )
        initial = null;
      if (INLINE_TYPES.has(activeField.type) || POPOVER_TYPES.has(activeField.type))
        setEditing({ initial, recordId: activeRecord.id });
    },
    [canEdit, activeRecord, activeField, commit, props.onPressButton, suggesting, toast],
  );

  // ---- clipboard and bulk cell operations
  const rangeRecords = useCallback(
    async () => (range ? win.range(range.r0, range.r1 + 1) : []),
    [range, win],
  );

  const copy = useCallback(async () => {
    if (!range) return;
    const records = await rangeRecords();
    const text = toTsv(
      rangeToRows(records, fields.slice(range.c0, range.c1 + 1), memberById, (id) =>
        bundle.fields.find((f) => f.id === id),
      ),
    );
    await navigator.clipboard.writeText(text).catch(() => {});
    const copied = records.length * (range.c1 - range.c0 + 1);
    toast(`Copied ${copied.toLocaleString()} cell${copied === 1 ? "" : "s"}`);
  }, [range, rangeRecords, fields, memberById, bundle.fields, toast]);

  const clearRange = useCallback(async () => {
    if (!range || !canEdit) return;
    const records = await rangeRecords();
    const targets = fields
      .slice(range.c0, range.c1 + 1)
      .filter((f) => writable(f) || f.type === "link" || f.type === "attachment");
    if (!targets.length) return;
    await actions.setCells(
      records.map((r) => ({
        id: r.id,
        cells: Object.fromEntries(targets.map((f) => [f.id, emptyValue(f)])),
      })),
    );
  }, [range, canEdit, rangeRecords, fields, actions]);

  const fillDown = useCallback(async () => {
    if (!range || range.r1 === range.r0 || !canEdit) return;
    const records = await rangeRecords();
    const source = records[0];
    if (!source) return;
    const targets = fields.slice(range.c0, range.c1 + 1).filter((f) => !COMPUTED_TYPES.has(f.type));
    await actions.setCells(
      records.slice(1).map((r) => ({
        id: r.id,
        cells: Object.fromEntries(targets.map((f) => [f.id, source.cells[f.id] ?? emptyValue(f)])),
      })),
    );
  }, [range, canEdit, rangeRecords, fields, actions]);

  const paste = useCallback(
    async (text: string) => {
      if (!active || !canEdit) return;
      const rows = parseTsv(text).slice(0, 5000);
      if (!rows.length) return;
      // A single copied value pastes into every selected cell.
      const fillRange =
        range &&
        rows.length === 1 &&
        rows[0]!.length === 1 &&
        (range.r1 > range.r0 || range.c1 > range.c0);
      const height = fillRange ? range!.r1 - range!.r0 + 1 : rows.length;
      const width = fillRange ? range!.c1 - range!.c0 + 1 : Math.max(...rows.map((r) => r.length));
      const startRow = fillRange ? range!.r0 : active.row;
      const startCol = fillRange ? range!.c0 : active.col;
      let targetFields = fields.slice(startCol, startCol + width);
      const textAt = (r: number, c: number) => (fillRange ? rows[0]![0]! : (rows[r]?.[c] ?? ""));
      // New select options, if this person may add them.
      if (canManage) {
        for (const [c, f] of targetFields.entries()) {
          const names = missingOptions(
            f,
            Array.from({ length: height }, (_, r) => textAt(r, c)),
          );
          if (!names.length) continue;
          const colors = [
            "blue",
            "green",
            "orange",
            "purple",
            "pink",
            "yellow",
            "red",
            "brown",
            "gray",
          ];
          const options = [
            ...(f.config.options ?? []),
            ...names.map((name, i) => ({
              id: `p${Date.now().toString(36)}${i}`,
              name,
              color: colors[(f.config.options?.length ?? 0 + i) % colors.length]!,
            })),
          ];
          const res = await basePatch<{ field: BaseField; schema: never }>(
            `/api/bases/${baseId}/fields/${f.id}`,
            { config: { options } },
          );
          setSchema(res.schema);
          targetFields = targetFields.map((x) => (x.id === f.id ? res.field : x));
        }
      }
      const existing = await win.range(startRow, Math.min(total, startRow + height));
      const changes = existing.map((record, r) => ({
        id: record.id,
        cells: Object.fromEntries(
          targetFields
            .map((f, c) => [f.id, pastedValue(f, textAt(r, c), members)] as const)
            .filter(([, v]) => v !== undefined),
        ),
      }));
      await actions.setCells(changes.filter((c) => Object.keys(c.cells).length));
      const extra = height - existing.length;
      if (extra > 0) {
        const creates = Array.from({ length: extra }, (_, k) => {
          const r = existing.length + k;
          return Object.fromEntries(
            targetFields
              .map((f, c) => [f.id, pastedValue(f, textAt(r, c), members)] as const)
              .filter(([, v]) => v !== undefined && v !== null),
          );
        });
        const created = await actions.create(creates);
        for (const rec of created) win.append(rec);
      }
      setAnchor({ row: startRow, col: startCol });
      setActive({
        row: startRow + height - 1,
        col: Math.min(fields.length - 1, startCol + width - 1),
      });
    },
    [active, canEdit, range, fields, canManage, baseId, setSchema, win, total, members, actions],
  );

  // Keys typed between clicking "New record" and the record existing belong to the new
  // record, not to whichever cell was active before; they are held and replayed into it.
  const pendingAdd = useRef<{ typed: string; commit?: boolean } | null>(null);
  const addRow = useCallback(async () => {
    if (pendingAdd.current) return;
    const pending: { typed: string; commit?: boolean } = { typed: "" };
    pendingAdd.current = pending;
    setEditing(null);
    setActive(null);
    scrollRef.current?.focus({ preventScroll: true });
    const created = await actions.create([{}]).finally(() => {
      pendingAdd.current = null;
    });
    if (!created[0]) return;
    if (props.config.groupBy || props.config.sorts?.length) await win.reload();
    else win.append(created[0]);
    const index = win.indexOf(created[0].id);
    if (index >= 0) {
      setActive({ row: index, col: 0 });
      setAnchor(null);
      requestAnimationFrame(() => scrollToCell({ row: index, col: 0 }));
      const first = fields[0];
      if (pending.typed && first && (INLINE_TYPES.has(first.type) || first.type === "long_text")) {
        // Enter already pressed: the whole value was typed before the record existed.
        if (pending.commit) commit(created[0], first, pending.typed);
        else setEditing({ initial: pending.typed, recordId: created[0].id });
      }
    }
  }, [actions, win, props.config.groupBy, props.config.sorts, scrollToCell, fields, commit]);

  // Group headers carry the view's column summaries, so a changed summary refetches them.
  const summariesKey = JSON.stringify(config.aggregates ?? {});
  const firstSummaries = useRef(true);
  useEffect(() => {
    if (firstSummaries.current) {
      firstSummaries.current = false;
      return;
    }
    if (!config.groupBy) return;
    win.groupsStale = true;
    win.scheduleRefetch();
  }, [summariesKey]);

  // ---- manual row order
  // Rows can only be dragged where the order shown is the table's own: no sort, no grouping
  // and no search, any of which would put the row straight back where the view wants it.
  const canReorder =
    canEdit &&
    !suggesting &&
    !config.sorts?.length &&
    !config.groupBy &&
    !win.spec.search &&
    total > 1;
  const startReorder = useCallback(
    (e: React.PointerEvent, row: number) => {
      const el = scrollRef.current;
      const record = win.at(row);
      if (!el || !record || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      // Dragging one of several selected rows moves the whole selection.
      const ids = !selection.all && selection.ids.has(record.id) ? [...selection.ids] : [record.id];
      let target: number | null = null;
      const indexAt = (clientY: number) => {
        const y = clientY - el.getBoundingClientRect().top + el.scrollTop - HEADER_H;
        return Math.max(0, Math.min(total, Math.round(y / rowHeight)));
      };
      const onMove = (ev: PointerEvent) => {
        target = indexAt(ev.clientY);
        setDropAt(target);
        // Nudge the grid along when the pointer nears its top or bottom edge.
        const rect = el.getBoundingClientRect();
        if (ev.clientY > rect.bottom - 48) el.scrollTop += 18;
        else if (ev.clientY < rect.top + HEADER_H + 24) el.scrollTop -= 18;
      };
      const finish = async (ev: PointerEvent) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        setDropAt(null);
        if (ev.type === "pointercancel" || target === null) return;
        const before = target < total ? win.at(target) : null;
        // Dropped on a stretch that has not loaded, or back where it started: nothing to do.
        if (target < total && !before) return;
        if (before && ids.includes(before.id)) return;
        if (ids.length === 1 && (target === row || target === row + 1)) return;
        try {
          const { basePost } = await import("../api");
          await basePost(`/api/bases/${baseId}/tables/${tableId}/records/reorder`, {
            ids: ids.slice(0, 500),
            beforeId: before ? before.id : null,
          });
          await win.reload();
        } catch (err) {
          toast((err as Error).message || "Could not move the rows", { tone: "error" });
        }
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    },
    [win, selection, total, rowHeight, baseId, tableId, toast],
  );

  // ---- keyboard
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (editing) return;
    const mod = e.metaKey || e.ctrlKey;
    if (pendingAdd.current) {
      if (e.key.length === 1 && !mod && !e.altKey) pendingAdd.current.typed += e.key;
      else if (e.key === "Enter" || e.key === "Tab") pendingAdd.current.commit = true;
      else if (e.key === "Backspace")
        pendingAdd.current.typed = pendingAdd.current.typed.slice(0, -1);
      e.preventDefault();
      return;
    }
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      void (e.shiftKey ? actions.redoLast() : actions.undoLast());
      return;
    }
    if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      void actions.redoLast();
      return;
    }
    if (mod && e.key.toLowerCase() === "a") {
      e.preventDefault();
      onSelection({ all: true, ids: new Set(), except: new Set() });
      return;
    }
    if (!active) {
      if (e.key.startsWith("Arrow") && total) moveTo({ row: 0, col: 0 });
      return;
    }
    if (mod && e.key.toLowerCase() === "c") {
      e.preventDefault();
      void copy();
      return;
    }
    if (mod && e.key.toLowerCase() === "d") {
      e.preventDefault();
      void fillDown();
      return;
    }
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        moveTo({ row: mod ? total - 1 : active.row + 1, col: active.col }, e.shiftKey);
        return;
      case "ArrowUp":
        e.preventDefault();
        moveTo({ row: mod ? 0 : active.row - 1, col: active.col }, e.shiftKey);
        return;
      case "ArrowRight":
        e.preventDefault();
        moveTo({ row: active.row, col: mod ? fields.length - 1 : active.col + 1 }, e.shiftKey);
        return;
      case "ArrowLeft":
        e.preventDefault();
        moveTo({ row: active.row, col: mod ? 0 : active.col - 1 }, e.shiftKey);
        return;
      case "Tab":
        e.preventDefault();
        moveTo({ row: active.row, col: active.col + (e.shiftKey ? -1 : 1) });
        return;
      case "Home":
        e.preventDefault();
        moveTo({ row: active.row, col: 0 });
        return;
      case "End":
        e.preventDefault();
        moveTo({ row: active.row, col: fields.length - 1 });
        return;
      case "PageDown":
        e.preventDefault();
        moveTo({ row: active.row + 20, col: active.col }, e.shiftKey);
        return;
      case "PageUp":
        e.preventDefault();
        moveTo({ row: active.row - 20, col: active.col }, e.shiftKey);
        return;
      case "Enter":
        e.preventDefault();
        if (e.shiftKey && activeRecord) props.onOpenRecord(activeRecord.id);
        else startEdit(null);
        return;
      case "Escape":
        setAnchor(null);
        if (selection.all || selection.ids.size) onSelection(emptySelection());
        else setActive(null);
        return;
      case "Backspace":
      case "Delete":
        e.preventDefault();
        void clearRange();
        return;
      case " ":
        e.preventDefault();
        if (e.shiftKey && activeRecord) props.onOpenRecord(activeRecord.id);
        else if (activeField?.type === "checkbox") startEdit(null);
        else if (activeRecord) props.onOpenRecord(activeRecord.id);
        return;
    }
    if (e.key.length === 1 && !mod && !e.altKey) {
      e.preventDefault();
      startEdit(e.key);
    }
  };

  // ---- pointer: cell ranges, row marquee, autoscroll
  const pointToCell = useCallback(
    (clientX: number, clientY: number): { row: number | null; col: number; contentY: number } => {
      const el = scrollRef.current!;
      const rect = el.getBoundingClientRect();
      const viewX = clientX - rect.left;
      const contentY = clientY - rect.top + el.scrollTop;
      let col: number;
      if (viewX < GUTTER) col = -1;
      else if (viewX < GUTTER + widths[0]!) col = 0;
      else {
        const x = viewX + el.scrollLeft;
        col = fields.length - 1;
        for (let i = 1; i < fields.length; i++)
          if (x < lefts[i]! + widths[i]!) {
            col = i;
            break;
          }
      }
      const vItem = virtualizer.getVirtualItemForOffset(contentY);
      const it = vItem ? itemAt(vItem.index) : null;
      return { row: it && it.kind === "row" ? it.index : null, col, contentY };
    },
    [widths, lefts, fields.length, virtualizer, itemAt],
  );

  const autoScroll = (clientX: number, clientY: number) => {
    const el = scrollRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const edge = 40;
    if (clientY < rect.top + HEADER_H + edge) el.scrollTop -= 18;
    else if (clientY > rect.bottom - FOOTER_H - edge) el.scrollTop += 18;
    if (clientX > rect.right - edge) el.scrollLeft += 18;
    else if (clientX < rect.left + GUTTER + widths[0]! + 10 && el.scrollLeft > 0)
      el.scrollLeft -= 18;
  };

  const startCellDrag = (e: React.PointerEvent, row: number, col: number) => {
    if (e.button !== 0) return;
    scrollRef.current?.focus({ preventScroll: true });
    if (editing) setEditing(null);
    if (e.shiftKey && active) {
      if (!anchor) setAnchor(active);
      setActive({ row, col });
      return;
    }
    setActive({ row, col });
    setAnchor(null);
    dragStop.current?.();
    let last = { row, col };
    let lastPoint = { x: e.clientX, y: e.clientY };
    const tick = setInterval(() => {
      autoScroll(lastPoint.x, lastPoint.y);
      const hit = pointToCell(lastPoint.x, lastPoint.y);
      if (hit.row !== null && hit.col >= 0 && (hit.row !== last.row || hit.col !== last.col)) {
        last = { row: hit.row, col: hit.col };
        setAnchor((a) => a ?? { row, col });
        setActive(last);
      }
    }, 50);
    const move = (ev: PointerEvent) => {
      lastPoint = { x: ev.clientX, y: ev.clientY };
    };
    const stop = () => {
      clearInterval(tick);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      dragStop.current = null;
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    dragStop.current = stop;
  };

  /** Rows between two positions, loading any that scrolled past unseen. */
  const selectRowRange = useCallback(
    async (a: number, b: number, base: RowSelection) => {
      const lo = Math.max(0, Math.min(a, b));
      const hi = Math.min(total - 1, Math.max(a, b));
      const records = await win.range(lo, hi + 1);
      const ids = new Set(base.ids);
      const except = new Set(base.except);
      for (const r of records) {
        ids.add(r.id);
        except.delete(r.id);
      }
      onSelection({ all: base.all, ids, except });
    },
    [total, win, onSelection],
  );

  const lastClickedRow = useRef<number | null>(null);

  /** Drag in the gutter or on empty space to marquee-select rows. */
  const startMarquee = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const el = scrollRef.current!;
    const rect = el.getBoundingClientRect();
    const start = {
      x: e.clientX - rect.left + el.scrollLeft,
      y: e.clientY - rect.top + el.scrollTop,
    };
    const additive = e.metaKey || e.ctrlKey || e.shiftKey;
    const base = additive ? selection : emptySelection();
    dragStop.current?.();
    const startHit = pointToCell(e.clientX, e.clientY);
    let moved = false;
    let point = { x: e.clientX, y: e.clientY };
    const update = () => {
      const r = el.getBoundingClientRect();
      const cur = { x: point.x - r.left + el.scrollLeft, y: point.y - r.top + el.scrollTop };
      if (!moved && Math.abs(cur.y - start.y) < 4 && Math.abs(cur.x - start.x) < 4) return;
      moved = true;
      setMarquee({ x0: start.x, y0: start.y, x1: cur.x, y1: cur.y });
      const y0 = Math.min(start.y, cur.y);
      const y1 = Math.max(start.y, cur.y);
      const firstItem = virtualizer.getVirtualItemForOffset(Math.max(HEADER_H, y0));
      const lastItem = virtualizer.getVirtualItemForOffset(y1);
      if (!firstItem || !lastItem) return;
      let lo = Number.POSITIVE_INFINITY;
      let hi = -1;
      for (let i = firstItem.index; i <= lastItem.index; i++) {
        const it = itemAt(i);
        if (it.kind === "row") {
          lo = Math.min(lo, it.index);
          hi = Math.max(hi, it.index);
        }
      }
      if (hi >= 0) void selectRowRange(lo, hi, base);
      else onSelection(base);
    };
    const tick = setInterval(() => {
      autoScroll(point.x, point.y);
      update();
    }, 50);
    const move = (ev: PointerEvent) => {
      point = { x: ev.clientX, y: ev.clientY };
      update();
    };
    const stop = () => {
      clearInterval(tick);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      dragStop.current = null;
    };
    const up = () => {
      stop();
      setMarquee(null);
      if (!moved && startHit.row !== null && startHit.col === -1) {
        // A plain click in the gutter toggles that row; shift-click selects a range.
        const row = startHit.row;
        const record = win.at(row);
        if (!record) return;
        if (e.shiftKey && lastClickedRow.current !== null)
          void selectRowRange(lastClickedRow.current, row, selection);
        else toggleRow(record.id);
        lastClickedRow.current = row;
      } else if (!moved && startHit.col !== -1) {
        setActive(null);
        if (!additive) onSelection(emptySelection());
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    dragStop.current = stop;
  };

  const toggleRow = (id: number) => {
    const next: RowSelection = {
      all: selection.all,
      ids: new Set(selection.ids),
      except: new Set(selection.except),
    };
    if (selection.all) next.except.has(id) ? next.except.delete(id) : next.except.add(id);
    else next.ids.has(id) ? next.ids.delete(id) : next.ids.add(id);
    onSelection(next);
  };

  // Native clipboard events carry the pasted text.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onPaste = (e: ClipboardEvent) => {
      if (editing) return;
      const text = e.clipboardData?.getData("text/plain");
      if (!text) return;
      e.preventDefault();
      void paste(text);
    };
    el.addEventListener("paste", onPaste);
    return () => el.removeEventListener("paste", onPaste);
  }, [paste, editing]);

  const selectedCount = selection.all ? total - selection.except.size : selection.ids.size;
  const fieldMap = useMemo(() => new Map(props.allFields.map((f) => [f.id, f])), [props.allFields]);
  const colorFor = useCallback(
    (record: RecordDTO) => recordColor(config, fieldMap, record),
    [config.colorBySelect, config.colorRules, fieldMap],
  );

  // Cell outlines and row markers follow the record wherever it shows in this table.
  const peers = props.room.peers.filter((p) => p.cursor?.tableId === tableId);
  const totalHeight = virtualizer.getTotalSize();
  const now = Date.now();

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {selectedCount > 0 ? (
        <SelectionBar
          count={selectedCount}
          canEdit={canEdit && !suggesting}
          fields={fields}
          onRestrict={
            selection.all || selection.ids.size > 500
              ? undefined
              : () => setRestricting([...selection.ids])
          }
          onClear={() => onSelection(emptySelection())}
          onDelete={async () => {
            const loaded = selection.all
              ? []
              : [...selection.ids].map((id) => win.get(id)).filter((r): r is RecordDTO => !!r);
            const n = await actions.remove(
              selection.all
                ? {
                    all: {
                      filter: win.spec.filter,
                      search: win.spec.search || undefined,
                      exceptIds: [...selection.except],
                    },
                  }
                : { ids: [...selection.ids] },
              loaded,
            );
            onSelection(emptySelection());
            setActive(null);
            await win.reload();
            toast(`Deleted ${n} record${n === 1 ? "" : "s"}`, {
              action: loaded.length
                ? { label: "Undo", onClick: () => void actions.undoLast() }
                : undefined,
            });
          }}
          onSetField={async (field, value) => {
            const sel = selection.all
              ? {
                  all: {
                    filter: win.spec.filter,
                    search: win.spec.search || undefined,
                    exceptIds: [...selection.except],
                  },
                }
              : { ids: [...selection.ids] };
            try {
              const { basePost } = await import("../api");
              const res = await basePost<{ count: number }>(
                `/api/bases/${baseId}/tables/${tableId}/records/bulk`,
                { action: "update", selection: sel, cells: { [field.id]: value } },
              );
              await win.refetchLoaded();
              toast(`Updated ${res.count} record${res.count === 1 ? "" : "s"}`);
            } catch (err) {
              toast((err as Error).message, { tone: "error" });
            }
          }}
        />
      ) : null}
      <div
        ref={scrollRef}
        data-grid-scroll
        role="grid"
        aria-rowcount={total}
        aria-colcount={fields.length}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the grid is a composite widget that owns keyboard focus
        tabIndex={0}
        onKeyDown={onKeyDown}
        onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}
        className="easel-scroll relative min-h-0 flex-1 select-none overflow-auto outline-none"
      >
        <div
          className="relative flex min-h-full flex-col"
          style={{ width: totalWidth, height: totalHeight }}
        >
          <GridHeader
            tableId={tableId}
            fields={fields}
            widths={widths}
            lefts={lefts}
            colStart={colStart}
            colEnd={colEnd}
            totalWidth={totalWidth}
            config={config}
            onConfig={props.onConfig}
            allSelected={selection.all && !selection.except.size}
            someSelected={selectedCount > 0}
            onSelectAll={(on) =>
              onSelection(on ? { all: true, ids: new Set(), except: new Set() } : emptySelection())
            }
            activeCols={range ? [range.c0, range.c1] : null}
            onSelectColumn={(col) => {
              if (!total) return;
              setAnchor({ row: 0, col });
              setActive({ row: total - 1, col });
            }}
          />
          <div className="flex-1" />
          {virtualRows.map((v) => {
            const it = itemAt(v.index);
            if (it.kind === "group") {
              const gf = config.groupBy ? fieldMap.get(config.groupBy.fieldId) : undefined;
              return (
                <GroupHeader
                  key={`g${it.group}`}
                  top={v.start}
                  width={totalWidth}
                  field={gf}
                  value={it.key}
                  count={it.count}
                  summaries={fields.flatMap((f, i) => {
                    const fn = props.config.aggregates?.[f.id];
                    const v = it.values?.[f.id];
                    // The first column is covered by the group's own label.
                    if (i === 0 || !fn || fn === "none" || v === undefined) return [];
                    return [
                      {
                        id: f.id,
                        left: lefts[i]!,
                        width: widths[i]!,
                        label: AGGREGATE_LABELS[fn],
                        text: formatAggregate(f, fn, v, it.count),
                      },
                    ];
                  })}
                  collapsed={it.collapsed}
                  onToggle={() =>
                    setCollapsed((c) => {
                      const next = new Set(c);
                      const k = groupKey(it.key);
                      next.has(k) ? next.delete(k) : next.add(k);
                      return next;
                    })
                  }
                />
              );
            }
            if (it.kind === "add")
              return (
                <button
                  key="add"
                  type="button"
                  onClick={() => void addRow()}
                  className="easel-hover absolute left-0 flex items-center gap-2 border-b border-r border-[var(--border)] pl-3 text-left text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--bg-active)]"
                  style={{ top: v.start, height: ADD_ROW_H, width: contentWidth - ADD_COL_W }}
                >
                  <Plus size={15} aria-hidden className="shrink-0" /> New record
                </button>
              );
            const record = win.at(it.index);
            const inRange = range && it.index >= range.r0 && it.index <= range.r1;
            const peerHere = peers.filter(
              (p) => record && p.cursor?.rows?.includes(String(record.id)),
            );
            return (
              <Row
                key={record ? `r${record.id}` : `p${it.index}`}
                tableId={tableId}
                index={it.index}
                top={v.start}
                height={rowHeight}
                record={record}
                fields={fields}
                widths={widths}
                lefts={lefts}
                colStart={colStart}
                colEnd={colEnd}
                wrap={wrap}
                selected={!!record && isSelected(selection, record.id)}
                color={record ? colorFor(record) : null}
                activeCol={activeRow === it.index && active ? active.col : -1}
                range={inRange ? [range!.c0, range!.c1] : null}
                editing={activeRow === it.index && editing ? editing : null}
                peerColor={peerHere[0]?.user.color ?? null}
                peerCells={peers
                  .filter((p) => record && p.cursor?.cell?.rowId === String(record.id))
                  .map((p) => ({
                    fieldId: p.cursor!.cell!.fieldId,
                    color: p.user.color,
                    name: p.user.name,
                    editing: !!p.cursor!.editing,
                  }))}
                flashes={record ? flashesFor(win, record.id, now) : null}
                canEdit={canEdit}
                onCellDown={startCellDrag}
                onCellDouble={(row, col) => {
                  setActive({ row, col });
                  setAnchor(null);
                  requestAnimationFrame(() => startEditAt(row, col));
                }}
                onGutterDown={startMarquee}
                onReorderDown={canReorder ? startReorder : undefined}
                onToggle={toggleRow}
                onOpen={props.onOpenRecord}
                onContext={(ev, row) => {
                  ev.preventDefault();
                  if (!active || active.row !== row) {
                    setActive({ row, col: Math.max(0, pointToCell(ev.clientX, ev.clientY).col) });
                    setAnchor(null);
                  }
                  setMenu({ x: ev.clientX, y: ev.clientY, row });
                }}
                onCommit={commitFromRow}
                onExit={exitEditor}
                onButton={props.onPressButton}
              />
            );
          })}
          {/* Empty area below the rows and to the right of the columns starts a marquee. */}
          <div
            className="absolute"
            style={{
              top: HEADER_H,
              left: contentWidth,
              width: Math.max(0, totalWidth - contentWidth),
              height: Math.max(0, totalHeight - HEADER_H),
            }}
            onPointerDown={startMarquee}
          />
          {dropAt !== null ? (
            <div
              aria-hidden
              className="pointer-events-none absolute left-0 z-[6] h-[2px] bg-[var(--accent)]"
              style={{ top: HEADER_H + dropAt * rowHeight - 1, width: contentWidth }}
            />
          ) : null}
          {marquee ? (
            <div
              data-marquee
              className="pointer-events-none absolute z-[7] rounded-[2px] border border-[var(--accent)] bg-[var(--selection)] opacity-60"
              style={{
                left: Math.min(marquee.x0, marquee.x1),
                top: Math.min(marquee.y0, marquee.y1),
                width: Math.abs(marquee.x1 - marquee.x0),
                height: Math.abs(marquee.y1 - marquee.y0),
              }}
            />
          ) : null}
          <PointerCursors room={props.room} containerRef={scrollRef} viewId={place} />
          <GridFooter
            tableId={tableId}
            total={win.total}
            fields={fields}
            widths={widths}
            lefts={lefts}
            colStart={colStart}
            colEnd={colEnd}
            totalWidth={totalWidth}
            config={config}
            onConfig={props.onConfig}
            spec={win.spec}
            version={win.version}
          />
        </div>
        {win.error ? (
          <div
            role="alert"
            className="absolute inset-x-0 top-24 mx-auto flex w-fit max-w-[calc(100%-32px)] items-center gap-2 rounded-[6px] bg-[var(--bg-primary)] py-1 pl-3 pr-1 text-[14px] shadow-[var(--shadow-popover)]"
          >
            <span className="min-w-0 truncate text-[var(--danger-text)]">{win.error}</span>
            <Button size="xs" variant="outline" onClick={() => void win.reload()}>
              Try again
            </Button>
          </div>
        ) : null}
        {win.loaded() && total === 0 && !win.error ? (
          <div className="pointer-events-none absolute inset-x-0 top-[120px] px-6 text-center">
            <div className="text-[14px] font-medium text-[var(--text-secondary)]">
              {win.spec.search || win.spec.filter?.conditions.length
                ? "No records match"
                : "No records yet"}
            </div>
            <div className="mt-1 text-[13px] text-[var(--text-tertiary)]">
              {win.spec.search
                ? "Try a different search."
                : win.spec.filter?.conditions.length
                  ? "Change or remove the filters on this view."
                  : canEdit
                    ? "Add one with “New record”, or paste rows from a spreadsheet."
                    : "Records added to this table will show here."}
            </div>
          </div>
        ) : null}
      </div>
      {restricting ? (
        <RestrictRecordsDialog
          tableId={tableId}
          ids={restricting}
          open
          onOpenChange={(open) => !open && setRestricting(null)}
          onChanged={() => void win.refetchLoaded()}
        />
      ) : null}
      {menu ? (
        <RowMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          record={win.at(menu.row)}
          canEdit={canEdit}
          selectionCount={selectedCount}
          onExpand={(id) => props.onOpenRecord(id)}
          onRestrict={(record) =>
            // The whole selection when the record is part of it, else just this one.
            setTimeout(
              () =>
                setRestricting(
                  !selection.all && selection.ids.has(record.id) && selection.ids.size > 1
                    ? [...selection.ids].slice(0, 500)
                    : [record.id],
                ),
              0,
            )
          }
          onCopy={() => void copy()}
          onFill={() => void fillDown()}
          onClear={() => void clearRange()}
          onDuplicate={async (record) => {
            const cells = Object.fromEntries(
              props.allFields
                .filter((f) => !COMPUTED_TYPES.has(f.type))
                .map((f) => [
                  f.id,
                  f.type === "link"
                    ? ((record.cells[f.id] as { id: number }[]) ?? []).map((l) => l.id)
                    : record.cells[f.id],
                ]),
            );
            const [created] = await actions.create([cells]);
            if (created) {
              if (config.sorts?.length || config.groupBy) await win.reload();
              else win.append(created);
            }
          }}
          onDelete={async (record) => {
            const n = await actions.remove({ ids: [record.id] }, [record]);
            if (n) {
              setActive(null);
              await win.reload();
              toast("Deleted 1 record", {
                action: { label: "Undo", onClick: () => void actions.undoLast() },
              });
            }
          }}
        />
      ) : null}
    </div>
  );

  function startEditAt(row: number, col: number) {
    const record = win.at(row);
    const field = fields[col];
    if (!record || !field || !canEdit) return;
    if (field.type === "checkbox") return commit(record, field, !record.cells[field.id]);
    if (field.type === "button") return props.onPressButton(record, field);
    if (COMPUTED_TYPES.has(field.type) || field.type === "rating") {
      props.onOpenRecord(record.id);
      return;
    }
    setEditing({ initial: null, recordId: record.id });
  }
}

function flashesFor(win: RecordWindow, id: number, now: number): Map<string, string> | null {
  if (!win.flashes.size) return null;
  let out: Map<string, string> | null = null;
  for (const [key, f] of win.flashes) {
    if (f.until < now) {
      win.flashes.delete(key);
      continue;
    }
    const [rid, fieldId] = key.split(":");
    if (Number(rid) !== id) continue;
    if (!out) out = new Map();
    out.set(fieldId!, f.color);
  }
  return out;
}

type RowProps = {
  index: number;
  top: number;
  height: number;
  record: RecordDTO | undefined;
  fields: BaseField[];
  widths: number[];
  lefts: number[];
  colStart: number;
  colEnd: number;
  wrap: boolean;
  selected: boolean;
  color: string | null;
  activeCol: number;
  range: [number, number] | null;
  editing: { initial: string | null } | null;
  peerColor: string | null;
  peerCells: { fieldId: string; color: string; name: string; editing: boolean }[];
  flashes: Map<string, string> | null;
  canEdit: boolean;
  tableId: string;
  onCellDown: (e: React.PointerEvent, row: number, col: number) => void;
  onCellDouble: (row: number, col: number) => void;
  onGutterDown: (e: React.PointerEvent) => void;
  onReorderDown?: (e: React.PointerEvent, row: number) => void;
  onToggle: (id: number) => void;
  onOpen: (id: number) => void;
  onContext: (e: React.MouseEvent, row: number) => void;
  onCommit: (record: RecordDTO, field: BaseField, value: unknown) => void;
  onExit: (how: EditorExit) => void;
  onButton: (record: RecordDTO, field: BaseField) => void;
};

const Row = memo(function Row(p: RowProps) {
  const { record, fields, index } = p;
  // A record AI just wrote drops into place (src/database/ai-activity.ts).
  const arriving = useRowArrival(`base:${p.tableId}`, record ? String(record.id) : "");
  const rowBg = p.selected
    ? "bg-[color-mix(in_srgb,var(--accent)_7%,transparent)]"
    : "group-hover/row:bg-[var(--bg-hover)]";
  const cell = (col: number) => {
    const field = fields[col]!;
    const width = p.widths[col]!;
    const isActive = p.activeCol === col;
    const inRange =
      p.range && col >= p.range[0] && col <= p.range[1] && !(isActive && p.range[0] === p.range[1]);
    const peer = p.peerCells.find((c) => c.fieldId === field.id);
    const flash = p.flashes?.get(field.id);
    return (
      <div
        key={field.id}
        role="gridcell"
        aria-selected={isActive || !!inRange}
        onPointerDown={(e) => p.onCellDown(e, index, col)}
        onDoubleClick={() => p.onCellDouble(index, col)}
        className={cn(
          "absolute top-0 flex h-full shrink-0 border-b border-r border-[var(--border)] px-2 text-[14px] text-[var(--text-primary)]",
          p.wrap ? "items-start overflow-hidden py-[7px]" : "items-center",
          col === 0 && "z-[2] bg-[var(--bg-primary)]",
        )}
        style={{
          ...(col === 0 ? { position: "sticky", left: GUTTER } : { left: p.lefts[col] }),
          width,
          backgroundImage: inRange
            ? "linear-gradient(color-mix(in srgb, var(--accent) 10%, transparent), color-mix(in srgb, var(--accent) 10%, transparent))"
            : flash
              ? `linear-gradient(color-mix(in srgb, ${flash} 18%, transparent), color-mix(in srgb, ${flash} 18%, transparent))`
              : undefined,
        }}
      >
        {col === 0 ? <div className={cn("pointer-events-none absolute inset-0", rowBg)} /> : null}
        <div className="relative min-w-0 flex-1">
          {record ? (
            field.type === "button" ? (
              <button
                type="button"
                disabled={!p.canEdit || !field.config.automationId}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => p.onButton(record, field)}
                className="easel-hover easel-press h-6 max-w-full truncate rounded-[6px] px-2 text-[12px] font-medium hover:brightness-95 disabled:pointer-events-none disabled:opacity-40"
                style={{ background: chipVar(field.config.color ?? "blue") }}
              >
                {field.config.label ?? "Run"}
              </button>
            ) : (
              <SuggestedRecordCell tableId={p.tableId} record={record} field={field} wrap={p.wrap}>
                <CellView
                  field={field}
                  value={record.cells[field.id]}
                  wrap={p.wrap}
                  onRate={
                    p.canEdit && field.type === "rating" && !lockedFor(record)
                      ? (n) => p.onCommit(record, field, n)
                      : undefined
                  }
                />
              </SuggestedRecordCell>
            )
          ) : (
            <div className="h-3 w-2/3 rounded-[4px] bg-[var(--bg-hover)]" />
          )}
        </div>
        {isActive ? (
          <div className="pointer-events-none absolute -inset-px z-[2] rounded-[2px] shadow-[inset_0_0_0_2px_var(--accent)]" />
        ) : null}
        {peer && !isActive ? (
          <div
            className="pointer-events-none absolute -inset-px z-[2] rounded-[2px]"
            style={{ boxShadow: `inset 0 0 0 ${peer.editing ? 2 : 1.5}px ${peer.color}` }}
          >
            <span
              className="absolute -top-[15px] left-0 max-w-[140px] truncate rounded-t-[4px] px-1 text-[11px] font-medium leading-[15px] text-white"
              style={{ background: peer.color }}
            >
              {peer.name}
            </span>
          </div>
        ) : null}
        {isActive && p.editing && record ? (
          <CellEditor
            field={field}
            record={record}
            initial={p.editing.initial}
            onCommit={(v) => p.onCommit(record, field, v)}
            onExit={p.onExit}
          />
        ) : null}
      </div>
    );
  };
  const cells = [cell(0)];
  for (let i = Math.max(1, p.colStart); i < p.colEnd; i++) cells.push(cell(i));
  return (
    <div
      role="row"
      aria-rowindex={index + 2}
      data-ai-arrive={arriving !== null ? "" : undefined}
      className={cn(
        "group/row easel-row-hover absolute left-0 flex",
        p.selected
          ? "bg-[color-mix(in_srgb,var(--accent)_7%,transparent)]"
          : "hover:bg-[var(--bg-hover)]",
      )}
      style={{
        top: p.top,
        height: p.height,
        width: "100%",
        ...(arriving !== null ? ({ "--ai-step": arriving } as Record<string, number>) : {}),
      }}
      onContextMenu={(e) => p.onContext(e, index)}
    >
      <div
        className="z-[3] flex h-full shrink-0 items-center border-b border-r border-[var(--border)] bg-[var(--bg-primary)]"
        style={{ position: "sticky", left: 0, width: GUTTER }}
        onPointerDown={p.onGutterDown}
      >
        <div className={cn("pointer-events-none absolute inset-0", rowBg)} />
        {p.onReorderDown && record ? (
          <span
            aria-hidden
            title="Drag to reorder"
            onPointerDown={(e) => p.onReorderDown?.(e, index)}
            className="absolute inset-y-0 left-0 z-[1] flex w-3 cursor-grab items-center justify-center text-[var(--text-quaternary)] opacity-0 transition-[opacity,color] hover:text-[var(--text-secondary)] active:cursor-grabbing group-hover/row:opacity-100"
          >
            <GripVertical size={14} className="shrink-0" />
          </span>
        ) : null}
        {p.color ? (
          <div
            className="absolute inset-y-0 left-0 w-[3px]"
            style={{ background: `var(--color-text-${p.color})` }}
          />
        ) : null}
        {p.peerColor ? (
          <div
            className="absolute inset-y-0 left-[3px] w-[3px] opacity-70"
            style={{ background: p.peerColor }}
          />
        ) : null}
        <div className="relative flex w-full items-center pl-3 pr-1">
          <span
            className={cn(
              "flex w-7 items-center gap-0.5 text-[12px] tabular-nums text-[var(--text-tertiary)]",
              p.selected ? "hidden" : "group-hover/row:hidden",
            )}
          >
            {record?.restricted ? (
              <Lock
                size={11}
                aria-label={
                  record.restricted.member
                    ? "Restricted to the people added to it"
                    : "Only the people added to this record can edit it"
                }
              />
            ) : (
              index + 1
            )}
          </span>
          {/* The gutter's own pointer handler toggles on click and selects on drag. */}
          <span
            className={cn(
              "pointer-events-none w-7",
              p.selected ? "flex" : "hidden group-hover/row:flex",
            )}
          >
            <Checkbox checked={p.selected} onCheckedChange={() => {}} />
          </span>
          {record ? (
            <button
              type="button"
              aria-label="Expand record"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => p.onOpen(record.id)}
              className="easel-hover ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)] group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100 [@media(pointer:coarse)]:opacity-100"
            >
              <Maximize2 size={14} />
            </button>
          ) : null}
        </div>
      </div>
      {cells}
    </div>
  );
});

function GroupHeader({
  top,
  width,
  field,
  value,
  count,
  summaries,
  collapsed,
  onToggle,
}: {
  top: number;
  width: number;
  field: BaseField | undefined;
  value: unknown;
  count: number;
  summaries: { id: string; left: number; width: number; label: string; text: string }[];
  collapsed: boolean;
  onToggle: () => void;
}) {
  let label: React.ReactNode = <span className="text-[var(--text-tertiary)]">Empty</span>;
  if (value !== null && value !== undefined && value !== "" && field) {
    if (field.type === "single_select") {
      const o = field.config.options?.find((x) => x.id === value);
      label = o ? <Chip color={o.color}>{o.name}</Chip> : String(value);
    } else if (field.type === "checkbox") label = value ? "Checked" : "Unchecked";
    else if (
      field.type === "date" ||
      field.type === "created_time" ||
      field.type === "modified_time"
    )
      label = formatDateValue(
        { ...field, config: { ...field.config, includeTime: false } },
        String(value),
      );
    else if (field.type === "multi_select" || field.type === "user") {
      try {
        const ids = JSON.parse(String(value)) as string[];
        label = ids.length ? (
          field.type === "multi_select" ? (
            ids.map((id) => {
              const o = field.config.options?.find((x) => x.id === id);
              return o ? (
                <Chip key={id} color={o.color} className="mr-1">
                  {o.name}
                </Chip>
              ) : null;
            })
          ) : (
            <CellView field={field} value={ids} />
          )
        ) : (
          label
        );
      } catch {
        label = String(value);
      }
    } else label = <CellView field={field} value={value} />;
  }
  return (
    <div className="absolute left-0 z-[4] flex items-end" style={{ top, height: GROUP_H, width }}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        className="easel-hover sticky left-0 flex h-[34px] items-center gap-2 rounded-[6px] px-3 text-[14px] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
      >
        <ChevronRight
          size={14}
          aria-hidden
          data-open={!collapsed}
          className="easel-chevron shrink-0 text-[var(--text-tertiary)]"
        />
        <span className="text-[12px] text-[var(--text-tertiary)]">{field?.name}</span>
        <span className="flex items-center font-medium">{label}</span>
        <span className="text-[12px] tabular-nums text-[var(--text-tertiary)]">
          {count.toLocaleString()}
        </span>
      </button>
      {summaries.map((s) => (
        <span
          key={s.id}
          className="pointer-events-none absolute bottom-0 flex h-[34px] items-center justify-end gap-1 truncate px-2 text-[12px] tabular-nums"
          style={{ left: s.left, width: s.width }}
        >
          {/* In a narrow column the number matters more than its label. */}
          {s.width >= 170 ? <span className="text-[var(--text-tertiary)]">{s.label}</span> : null}
          <span className="truncate text-[var(--text-secondary)]" title={`${s.label} ${s.text}`}>
            {s.text}
          </span>
        </span>
      ))}
    </div>
  );
}

function SelectionBar({
  count,
  canEdit,
  fields,
  onClear,
  onDelete,
  onSetField,
  onRestrict,
}: {
  count: number;
  canEdit: boolean;
  fields: BaseField[];
  onClear: () => void;
  onDelete: () => Promise<void>;
  onSetField: (field: BaseField, value: unknown) => Promise<void>;
  /** Not offered for "every record" selections: access is set on records you can see. */
  onRestrict?: () => void;
}) {
  const confirm = useConfirm();
  const [deleting, setDeleting] = useState(false);
  const settable = fields.filter((f) => f.type === "checkbox" || f.type === "single_select");
  return (
    // Floats over the grid: selecting a row must not push every row down under the pointer.
    <div
      role="toolbar"
      aria-label="Selected records"
      className="easel-fade-up absolute bottom-[46px] left-1/2 z-[20] flex h-10 max-w-[calc(100%-16px)] -translate-x-1/2 items-center gap-1 rounded-[8px] bg-[var(--bg-primary)] pl-3 pr-1.5 text-[14px] shadow-[var(--shadow-popover)]"
    >
      <span className="whitespace-nowrap font-medium tabular-nums text-[var(--accent-text)]">
        {count.toLocaleString()} selected
      </span>
      {canEdit ? (
        <>
          <span aria-hidden className="mx-1.5 h-4 w-px shrink-0 bg-[var(--border)]" />
          {settable.length ? (
            <Menu modal={false}>
              <MenuTrigger asChild>
                <Button
                  size="sm"
                  variant="subtle"
                  className="data-[state=open]:bg-[var(--bg-hover)]"
                >
                  Set field
                  <ChevronDown size={14} aria-hidden className="text-[var(--text-tertiary)]" />
                </Button>
              </MenuTrigger>
              <MenuContent side="top" className="w-[220px]">
                <MenuLabel>
                  Set on {count.toLocaleString()} record{count === 1 ? "" : "s"}
                </MenuLabel>
                {settable.map((f) => (
                  <MenuSub key={f.id}>
                    <MenuSubTrigger icon={<Icon name={FIELD_META[f.type].icon} size={15} />}>
                      {f.name}
                    </MenuSubTrigger>
                    <MenuSubContent className="max-h-[320px] w-[220px]">
                      {f.type === "checkbox" ? (
                        <>
                          <MenuItem onSelect={() => void onSetField(f, true)}>Checked</MenuItem>
                          <MenuItem onSelect={() => void onSetField(f, false)}>Unchecked</MenuItem>
                        </>
                      ) : (
                        <>
                          {(f.config.options ?? []).map((o) => (
                            <MenuItem key={o.id} onSelect={() => void onSetField(f, o.id)}>
                              <Chip color={o.color}>{o.name}</Chip>
                            </MenuItem>
                          ))}
                          <MenuSeparator />
                          <MenuItem onSelect={() => void onSetField(f, null)}>
                            <span className="text-[var(--text-secondary)]">Clear</span>
                          </MenuItem>
                        </>
                      )}
                    </MenuSubContent>
                  </MenuSub>
                ))}
              </MenuContent>
            </Menu>
          ) : null}
          {onRestrict ? (
            <Button size="sm" variant="subtle" onClick={onRestrict}>
              <Lock size={14} aria-hidden /> Restrict
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="danger"
            loading={deleting}
            onClick={async () => {
              const records = `${count.toLocaleString()} record${count === 1 ? "" : "s"}`;
              if (
                !(await confirm({ title: `Delete ${records}?`, confirmLabel: `Delete ${records}` }))
              )
                return;
              setDeleting(true);
              try {
                await onDelete();
              } finally {
                setDeleting(false);
              }
            }}
          >
            {deleting ? null : <Trash2 size={14} aria-hidden />} Delete
          </Button>
        </>
      ) : null}
      <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-[var(--border)]" />
      <Tooltip label="Clear selection" shortcut="Escape">
        <Button size="iconSm" variant="subtle" aria-label="Clear selection" onClick={onClear}>
          <X size={14} />
        </Button>
      </Tooltip>
    </div>
  );
}

function RowMenu(props: {
  x: number;
  y: number;
  onClose: () => void;
  record: RecordDTO | undefined;
  canEdit: boolean;
  selectionCount: number;
  onExpand: (id: number) => void;
  onCopy: () => void;
  onFill: () => void;
  onClear: () => void;
  onDuplicate: (r: RecordDTO) => Promise<void>;
  onDelete: (r: RecordDTO) => Promise<void>;
  onRestrict: (r: RecordDTO) => void;
}) {
  const { record } = props;
  return (
    <Menu open onOpenChange={(o) => !o && props.onClose()} modal={false}>
      <MenuTrigger asChild>
        <span className="fixed h-px w-px" style={{ left: props.x, top: props.y }} />
      </MenuTrigger>
      <MenuContent className="w-[250px]">
        {record ? (
          <MenuItem
            icon={<Maximize2 size={15} />}
            shortcut="Shift+Space"
            onSelect={() => props.onExpand(record.id)}
          >
            Expand record
          </MenuItem>
        ) : null}
        <MenuItem icon={<Copy size={15} />} onSelect={props.onCopy} shortcut="Mod+C">
          Copy cells
        </MenuItem>
        {props.canEdit ? (
          <>
            <MenuItem icon={<ArrowDown size={15} />} onSelect={props.onFill} shortcut="Mod+D">
              Fill down
            </MenuItem>
            <MenuItem
              icon={<SquareSlash size={15} />}
              onSelect={props.onClear}
              shortcut="Backspace"
            >
              Clear cells
            </MenuItem>
            <MenuSeparator />
            {record ? (
              <MenuItem
                icon={<CopyPlus size={15} />}
                onSelect={() => void props.onDuplicate(record)}
              >
                Duplicate record
              </MenuItem>
            ) : null}
            {record ? (
              <MenuItem icon={<Lock size={15} />} onSelect={() => props.onRestrict(record)}>
                {props.selectionCount > 1
                  ? `Restrict access to ${props.selectionCount} records…`
                  : "Restrict access…"}
              </MenuItem>
            ) : null}
            {record ? (
              <MenuItem
                destructive
                icon={<Trash2 size={15} />}
                onSelect={() => void props.onDelete(record)}
              >
                Delete record
              </MenuItem>
            ) : null}
          </>
        ) : null}
      </MenuContent>
    </Menu>
  );
}
