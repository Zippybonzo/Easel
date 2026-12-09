"use client";

import { cn } from "@/lib/cn";
import { chipTextVar, chipVar } from "@/lib/colors";
import { scrollBehavior } from "@/lib/motion";
import { useIsMobile } from "@/lib/use-media-query";
import { useWorkspace } from "@/ui/app/providers";
import { Avatar } from "@/ui/avatar";
import { iconButtonClass } from "@/ui/button";
import { Calendar, useCalendarMonth } from "@/ui/date-picker";
import { EmptyState } from "@/ui/empty-state";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  GanttChart,
  Maximize2,
  Plus,
} from "@/ui/icons";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/ui/menu";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { viewerTimezone } from "../../properties/date";
import type { DatabaseStore } from "../../store";
import type { PropertyDTO, RowDTO, ViewOptions } from "../../types";
import { PropertyCell } from "../../ui/cells";
import { useDatabase } from "../../ui/context";
import { LoadMore } from "../../ui/load-more";
import { RowContextMenu } from "../../ui/row-context-menu";
import { timelineDefaultProperties } from "../../view-defaults";
import { GroupCount, GroupLabel, groupValues, newRowClass, toolbarButtonClass } from "../shared";
import { dayOf, isoForDay, nowPosition, todayDay } from "./dates";
import {
  BAR_HEIGHT,
  type DateProps,
  type DragMode,
  type Item,
  NEW_HEIGHT,
  ROW_HEIGHT,
  type Span,
  applyDrag,
  barRect,
  clampDays,
  connectorPath,
  dateForDay,
  dependencyEdges,
  indexAt,
  itemHeight,
  offsetsOf,
  previewSpan,
  spanLabel,
  spanOf,
  visibleColumns,
  visibleItems,
} from "./layout";
import { TimelineSettings } from "./settings";
import { useUndatedRows } from "./use-undated";
import {
  type DayWindow,
  type GridLine,
  type Tick,
  ZOOMS,
  ZOOM_ORDER,
  type ZoomKey,
  cellLabel,
  dayAtX,
  gridLines,
  nextWindow,
  normalizeZoom,
  pinnedLabel,
  shortDate,
  snapDays,
  ticks as tickCells,
  tickHiddenByToday,
  tierCells,
  tierStart,
  timelineRange,
  todayX,
  topLabel,
  weekendDays,
} from "./zoom";

const HEADER_TOP = 28;
const HEADER_BOTTOM = 26;
const HEADER_HEIGHT = HEADER_TOP + HEADER_BOTTOM;
const TITLE_COLUMN = "__title";
const DEFAULT_TITLE_WIDTH = 240;
const DEFAULT_COLUMN_WIDTH = 150;
const WINDOW_DEBOUNCE_MS = 140;
const EDGE_SCROLL_PX = 48;

type Drag = {
  rowId: string;
  mode: DragMode | "link";
  startX: number;
  startY: number;
  days: number;
  moved: boolean;
  x: number;
  y: number;
};

/**
 * The dashed placeholder under the pointer: on an undated row (click to schedule it that day) or
 * on a group's “New” lane (click to add a page on that day, in that group).
 */
type Ghost = { rowId: string | null; groupKey: string | null; day: number; top: number };

/** A bar's dates as its accessible name reads them: “Nov 18” or “Nov 18 to Nov 22”. */
const datesOf = (span: Span) => spanLabel(span, shortDate, " to ");

/** The width of the « / » toggle that opens and closes the table beside the timeline. */
const TOGGLE_WIDTH = 32;

const openTrigger =
  "data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-secondary)]";

export function TimelineView({ store }: { store: DatabaseStore }) {
  const { database, view, rows, groups, updateView, setDateWindow, updateValues } = store;
  const { openRow, readOnly } = useDatabase();
  const { workspace } = useWorkspace();
  const { toast } = useToast();
  const isMobile = useIsMobile();
  const markerId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const barHintId = `${markerId}-bar-hint`;

  const tz = useMemo(() => viewerTimezone(), []);
  const today = useMemo(() => todayDay(new Date(), tz), [tz]);
  const now = useMemo(() => nowPosition(new Date(), tz), [tz]);

  const options: ViewOptions = view?.options ?? {};
  const properties = database?.properties ?? [];
  const dateProperty =
    properties.find((p) => p.id === options.dateProperty && p.type === "date") ??
    properties.find((p) => p.type === "date") ??
    null;
  const endProperty =
    properties.find(
      (p) => p.id === options.endDateProperty && p.type === "date" && p.id !== dateProperty?.id,
    ) ?? null;
  const colorProperty =
    properties.find(
      (p) => p.id === options.colorPropertyId && (p.type === "select" || p.type === "status"),
    ) ?? null;
  const dependencyProperty =
    properties.find(
      (p) =>
        p.id === options.dependencies?.relationPropertyId &&
        p.type === "relation" &&
        p.config?.targetDatabaseId === database?.pageId,
    ) ?? null;

  const groupProperty = properties.find((p) => p.id === view?.group?.propertyId);
  // Shown after each bar, as Notion does: the view's visible properties (its Properties menu),
  // less the title (on the bar) and the grouping (the section header already says it).
  const visibleIds = view?.visibleProperties;
  const barProps = useMemo(() => {
    const ids = new Set(visibleIds ?? timelineDefaultProperties(properties));
    return properties.filter(
      (p) => ids.has(p.id) && p.type !== "title" && p.id !== groupProperty?.id,
    );
  }, [visibleIds, properties, groupProperty?.id]);

  const zoomKey = normalizeZoom(options.zoom);
  const zoom = ZOOMS[zoomKey];
  const dayWidth = zoom.dayWidth;
  const weekStart = (options.startWeekOn ?? workspace.startWeekOn ?? 1) as 0 | 1;
  const showWeekends = options.showWeekends !== false;
  const showTable = options.showTable !== false && !isMobile;
  const range = useMemo(() => timelineRange(zoomKey, today), [zoomKey, today]);
  const contentWidth = (range.end - range.start) * dayWidth;

  const tableProps = useMemo(
    () =>
      (options.tablePropertyIds ?? [])
        .map((id) => properties.find((p) => p.id === id))
        .filter((p): p is PropertyDTO => !!p && p.type !== "title"),
    [options.tablePropertyIds, properties],
  );
  const [liveWidths, setLiveWidths] = useState<Record<string, number> | null>(null);
  const widths = useMemo(() => {
    const saved = { ...(options.tableWidths ?? {}), ...(liveWidths ?? {}) };
    const out: Record<string, number> = {
      [TITLE_COLUMN]: saved[TITLE_COLUMN] ?? DEFAULT_TITLE_WIDTH,
    };
    for (const p of tableProps) out[p.id] = saved[p.id] ?? DEFAULT_COLUMN_WIDTH;
    return out;
  }, [options.tableWidths, liveWidths, tableProps]);
  const panelWidth = showTable ? Object.values(widths).reduce((a, b) => a + b, 0) : 0;

  const dateProps = useMemo<DateProps | null>(
    () => (dateProperty ? { dateId: dateProperty.id, endId: endProperty?.id ?? null } : null),
    [dateProperty?.id, endProperty?.id],
  );

  const undated = useUndatedRows(store, dateProperty?.id ?? null);
  const [undatedCollapsed, setUndatedCollapsed] = useState(false);
  const collapsedKey = JSON.stringify(view?.group?.collapsed ?? []);

  const items = useMemo(() => {
    const collapsed = new Set<string>(JSON.parse(collapsedKey));
    const out: Item[] = [];
    const seen = new Set<string>();
    const push = (list: RowDTO[]) => {
      for (const row of list) {
        seen.add(row.id);
        out.push({ kind: "row", row });
      }
    };
    if (groups) {
      for (const group of groups) {
        const isCollapsed = collapsed.has(group.key);
        out.push({
          kind: "group",
          key: group.key,
          label: group.label,
          color: group.color,
          count: group.count,
          collapsed: isCollapsed,
        });
        if (isCollapsed) continue;
        push(group.rows ?? []);
        if (group.nextCursor) out.push({ kind: "more", key: group.key });
        if (!readOnly) out.push({ kind: "new", groupKey: group.key });
      }
    } else {
      push(rows);
      if (store.hasMore) out.push({ kind: "more", key: "" });
      if (!readOnly) out.push({ kind: "new", groupKey: null });
    }
    const extra = undated.rows.filter((r) => !seen.has(r.id));
    if (extra.length) {
      out.push({ kind: "undated-header", count: extra.length, collapsed: undatedCollapsed });
      if (!undatedCollapsed) {
        push(extra);
        if (undated.hasMore) out.push({ kind: "more", key: "__undated" });
      }
    }
    return out;
  }, [
    groups,
    rows,
    store.hasMore,
    undated.rows,
    undated.hasMore,
    undatedCollapsed,
    collapsedKey,
    readOnly,
  ]);

  const offsets = useMemo(() => offsetsOf(items), [items]);
  const bodyHeight = offsets[offsets.length - 1]! + ROW_HEIGHT * 2;

  const rowIndex = useMemo(() => {
    const map = new Map<string, { row: RowDTO; index: number }>();
    items.forEach((item, index) => {
      if (item.kind === "row" && !map.has(item.row.id))
        map.set(item.row.id, { row: item.row, index });
    });
    return map;
  }, [items]);

  const spans = useMemo(() => {
    const map = new Map<string, Span>();
    if (!dateProps) return map;
    for (const { row } of rowIndex.values()) {
      const span = spanOf(row, dateProps, tz, zoom.exactTime);
      if (span) map.set(row.id, span);
    }
    return map;
  }, [rowIndex, dateProps, tz, zoom.exactTime]);

  const allEdges = useMemo(
    () =>
      dependencyProperty
        ? dependencyEdges(
            [...rowIndex.values()].map((entry) => entry.row),
            dependencyProperty.id,
          )
        : [],
    [rowIndex, dependencyProperty?.id],
  );

  const colors = useMemo(() => {
    const map = new Map<string, string>();
    if (!colorProperty) return map;
    const byId = new Map((colorProperty.options ?? []).map((o) => [o.id, o.color]));
    for (const { row } of rowIndex.values()) {
      const value = row.values[colorProperty.id];
      const color = typeof value === "string" ? byId.get(value) : undefined;
      if (color) map.set(row.id, color);
    }
    return map;
  }, [rowIndex, colorProperty]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const laneRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState({ width: 960, height: 480 });
  const [scroll, setScroll] = useState({ left: 0, top: 0 });
  const timelineWidth = Math.max(120, viewport.width - panelWidth);
  const quantumX = Math.max(160, Math.floor(timelineWidth / 4));
  const quantumY = ROW_HEIGHT * 6;

  const windowRef = useRef<{ key: string; win: DayWindow } | null>(null);
  const windowTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const frame = useRef<number | null>(null);

  const syncWindow = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !view || !dateProperty) return;
    const width = Math.max(120, el.clientWidth - panelWidth);
    const visible = {
      from: range.start + el.scrollLeft / dayWidth,
      to: range.start + (el.scrollLeft + width) / dayWidth,
    };
    const key = `${view.id}:${dateProperty.id}:${endProperty?.id ?? ""}`;
    const current = windowRef.current?.key === key ? windowRef.current.win : null;
    const win = nextWindow(current, visible);
    if (win === current) return;
    windowRef.current = { key, win };
    setDateWindow({
      viewId: view.id,
      propertyId: dateProperty.id,
      endPropertyId: endProperty?.id ?? null,
      from: isoForDay(win.from),
      to: isoForDay(win.to),
    });
  }, [
    view?.id,
    dateProperty?.id,
    endProperty?.id,
    range.start,
    dayWidth,
    panelWidth,
    setDateWindow,
  ]);

  // The header's pinned label shows the period at the left edge with its year ("May 2024"),
  // while the others say only the month ("July"); it changes once per period scrolled past.
  const pinOffset = showTable || isMobile ? 0 : TOGGLE_WIDTH;
  const [pinnedStart, setPinnedStart] = useState<number | null>(null);
  const latest = useRef({
    syncWindow,
    quantumX,
    quantumY,
    range,
    dayWidth,
    zoom,
    weekStart,
    pinOffset,
  });
  latest.current = { syncWindow, quantumX, quantumY, range, dayWidth, zoom, weekStart, pinOffset };

  const readScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const { quantumX: qx, quantumY: qy, ...at } = latest.current;
    const left = Math.floor(el.scrollLeft / qx) * qx;
    const top = Math.floor(el.scrollTop / qy) * qy;
    setScroll((prev) => (prev.left === left && prev.top === top ? prev : { left, top }));
    const edge = at.range.start + (el.scrollLeft + at.pinOffset) / at.dayWidth;
    const pinned = tierStart(at.zoom.top, Math.floor(edge), at.weekStart);
    setPinnedStart((prev) => (prev === pinned ? prev : pinned));
  }, []);

  const onScroll = useCallback(() => {
    if (frame.current === null)
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        readScroll();
      });
    if (windowTimer.current) clearTimeout(windowTimer.current);
    windowTimer.current = setTimeout(() => latest.current.syncWindow(), WINDOW_DEBOUNCE_MS);
  }, [readScroll]);

  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      if (windowTimer.current) clearTimeout(windowTimer.current);
    },
    [],
  );

  const mounted = !!database && !!view && !!dateProperty;

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () =>
      setViewport((prev) =>
        prev.width === el.clientWidth && prev.height === el.clientHeight
          ? prev
          : { width: el.clientWidth, height: el.clientHeight },
      );
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [mounted]);

  const anchor = useRef<{ day: number; offset: number } | null>(null);
  const positioned = useRef<string | null>(null);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const key = `${zoomKey}:${range.start}`;
    if (positioned.current === key) return;
    positioned.current = key;
    const width = Math.max(120, el.clientWidth - panelWidth);
    const target = anchor.current ?? { day: today, offset: Math.round(width * 0.3) };
    anchor.current = null;
    el.scrollLeft = Math.max(0, (target.day - range.start) * dayWidth - target.offset);
    readScroll();
    syncWindow();
  }, [mounted, zoomKey, range.start, dayWidth]);

  useEffect(() => {
    if (mounted) syncWindow();
  }, [mounted, view?.id, dateProperty?.id, endProperty?.id]);

  const scrollToDay = useCallback(
    (day: number, smooth = true) => {
      const el = scrollRef.current;
      if (!el) return;
      const width = Math.max(120, el.clientWidth - panelWidth);
      el.scrollTo({
        left: Math.max(0, (day - range.start) * dayWidth - width * 0.3),
        behavior: smooth ? scrollBehavior() : "auto",
      });
    },
    [range.start, dayWidth, panelWidth],
  );

  useEffect(() => {
    if (mounted) readScroll();
  }, [mounted, pinOffset, readScroll]);

  const page = (direction: 1 | -1) => {
    const el = scrollRef.current;
    if (!el) return;
    const width = Math.max(120, el.clientWidth - panelWidth);
    el.scrollBy({ left: direction * width * 0.85, behavior: scrollBehavior() });
  };

  const changeZoom = (next: ZoomKey) => {
    const el = scrollRef.current;
    if (el && next !== zoomKey) {
      const width = Math.max(120, el.clientWidth - panelWidth);
      const offset = width / 2;
      anchor.current = { day: range.start + (el.scrollLeft + offset) / dayWidth, offset };
    }
    updateView({ options: { zoom: next } });
  };

  const [jumpMonth, setJumpMonth] = useCalendarMonth(isoForDay(today));

  const columns = useMemo(
    () =>
      visibleColumns(scroll.left, timelineWidth, range.start, dayWidth, timelineWidth + quantumX),
    [scroll.left, timelineWidth, range.start, dayWidth, quantumX],
  );
  const renderFrom = Math.max(range.start, columns.from);
  const renderTo = Math.min(range.end, columns.to);
  const topCells = useMemo(
    () => tierCells(zoom.top, renderFrom, renderTo, weekStart),
    [zoom.top, renderFrom, renderTo, weekStart],
  );
  const tickList = useMemo(
    () => tickCells(zoomKey, renderFrom, renderTo, weekStart, range.start),
    [zoomKey, renderFrom, renderTo, weekStart, range.start],
  );
  const lines = useMemo(
    () => gridLines(zoomKey, renderFrom, renderTo, weekStart, range.start),
    [zoomKey, renderFrom, renderTo, weekStart, range.start],
  );
  const weekends = useMemo(
    () => (zoom.weekends && showWeekends ? weekendDays(renderFrom, renderTo) : []),
    [zoom.weekends, showWeekends, renderFrom, renderTo],
  );
  const visible = useMemo(
    () => visibleItems(offsets, scroll.top, scroll.top + viewport.height + quantumY, 6),
    [offsets, scroll.top, viewport.height, quantumY],
  );

  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  // A tap on an undated row's lane or a “New” lane (touch has no hover to show the ghost first).
  const tap = useRef<{
    rowId: string | null;
    groupKey: string | null;
    day: number;
    x: number;
    y: number;
  } | null>(null);
  const edgeScroll = useRef<{
    speed: number;
    frame: number | null;
    clientX: number;
    clientY: number;
  }>({
    speed: 0,
    frame: null,
    clientX: 0,
    clientY: 0,
  });

  const localPoint = (clientX: number, clientY: number) => {
    const rect = laneRef.current?.getBoundingClientRect();
    return rect ? { x: clientX - rect.left, y: clientY - rect.top } : { x: 0, y: 0 };
  };

  const updateDrag = (clientX: number, clientY: number) => {
    const current = dragRef.current;
    if (!current) return;
    const point = localPoint(clientX, clientY);
    const dx = point.x - current.startX;
    const dy = point.y - current.startY;
    const moved = current.moved || Math.abs(dx) > 3 || Math.abs(dy) > 3;
    if (!moved) return;
    let next: Drag;
    if (current.mode === "link") {
      next = { ...current, moved, x: point.x, y: point.y };
    } else {
      const span = spans.get(current.rowId);
      const days = span ? clampDays(span, current.mode, snapDays(dx, zoomKey)) : 0;
      if (current.moved && days === current.days) return;
      next = { ...current, moved, days };
    }
    dragRef.current = next;
    setDrag(next);
  };

  const stopEdgeScroll = () => {
    const state = edgeScroll.current;
    state.speed = 0;
    if (state.frame !== null) cancelAnimationFrame(state.frame);
    state.frame = null;
  };

  const runEdgeScroll = () => {
    const state = edgeScroll.current;
    const el = scrollRef.current;
    if (!el || !state.speed || !dragRef.current) {
      state.frame = null;
      return;
    }
    el.scrollLeft += state.speed;
    updateDrag(state.clientX, state.clientY);
    state.frame = requestAnimationFrame(runEdgeScroll);
  };

  const checkEdge = (clientX: number, clientY: number) => {
    const el = scrollRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const left = rect.left + panelWidth;
    const state = edgeScroll.current;
    state.clientX = clientX;
    state.clientY = clientY;
    state.speed =
      clientX > rect.right - EDGE_SCROLL_PX
        ? Math.min(24, (clientX - (rect.right - EDGE_SCROLL_PX)) / 2)
        : clientX < left + EDGE_SCROLL_PX
          ? -Math.min(24, (left + EDGE_SCROLL_PX - clientX) / 2)
          : 0;
    if (state.speed && state.frame === null) state.frame = requestAnimationFrame(runEdgeScroll);
  };

  const commitDates = useCallback(
    (row: RowDTO, patch: Record<string, unknown> | null) => {
      if (!patch) return;
      const inStore = !undated.rows.some((r) => r.id === row.id);
      if (!inStore) undated.remove(row.id);
      updateValues(row.id, patch)
        .then(() => (inStore ? undefined : store.reloadRows()))
        .catch(() => {
          if (!inStore) undated.reload();
        });
    },
    [undated, updateValues, store.reloadRows],
  );

  /**
   * The place a click would date something, under a point in the lane: an undated row (to
   * schedule it) or a “New” lane (to add a page there), with the day under the point.
   */
  const placeAt = (clientX: number, clientY: number) => {
    const point = localPoint(clientX, clientY);
    const index = indexAt(offsets, point.y);
    const item = index >= 0 ? items[index] : undefined;
    const day = dayAtX(point.x, range.start, zoomKey);
    if (item?.kind === "new") return { rowId: null, groupKey: item.groupKey, index, day };
    if (item?.kind !== "row" || spans.has(item.row.id)) return null;
    return { rowId: item.row.id, groupKey: null, index, day };
  };

  /** Dates an undated row on `day`, or adds a page on `day` to a “New” lane's group. */
  const placeOn = (place: { rowId: string | null; groupKey: string | null; day: number }) => {
    if (!dateProps) return;
    if (place.rowId === null) {
      void createDated(place.day, place.groupKey);
      return;
    }
    const row = rowIndex.get(place.rowId)?.row;
    if (row) commitDates(row, { [dateProps.dateId]: dateForDay(place.day) });
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("[data-undated]")) return;
    const bar = target.closest<HTMLElement>("[data-bar]");
    if (bar && target.closest("[data-open]")) {
      // The hover “Open” on a bar opens it at once, without starting a drag.
      e.preventDefault();
      openRow(bar.dataset.bar!);
      return;
    }
    if (!bar) {
      if (ghost && !readOnly && dateProps) {
        placeOn(ghost);
        setGhost(null);
      } else if (e.pointerType !== "mouse" && !readOnly && dateProps) {
        const hit = placeAt(e.clientX, e.clientY);
        tap.current = hit ? { ...hit, x: e.clientX, y: e.clientY } : null;
      }
      setSelected(null);
      return;
    }
    const rowId = bar.dataset.bar!;
    const handle = (target.closest<HTMLElement>("[data-handle]")?.dataset.handle ?? "move") as
      | DragMode
      | "link";
    if (readOnly && handle !== "move") return;
    e.preventDefault();
    scrollRef.current?.focus({ preventScroll: true });
    setSelected(rowId);
    const point = localPoint(e.clientX, e.clientY);
    const next: Drag = {
      rowId,
      mode: handle,
      startX: point.x,
      startY: point.y,
      days: 0,
      moved: false,
      x: point.x,
      y: point.y,
    };
    dragRef.current = next;
    setDrag(next);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current) {
      if (readOnly) return;
      updateDrag(e.clientX, e.clientY);
      if (dragRef.current?.moved) checkEdge(e.clientX, e.clientY);
      return;
    }
    if (readOnly || !dateProps || e.pointerType !== "mouse") return;
    const hit = (e.target as HTMLElement).closest("[data-bar], [data-undated]")
      ? null
      : placeAt(e.clientX, e.clientY);
    if (hit) {
      if (ghost?.rowId !== hit.rowId || ghost.groupKey !== hit.groupKey || ghost.day !== hit.day)
        setGhost({
          rowId: hit.rowId,
          groupKey: hit.groupKey,
          day: hit.day,
          top: offsets[hit.index]!,
        });
    } else if (ghost) setGhost(null);
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const pending = tap.current;
    tap.current = null;
    // A tap (not a scroll) on an undated row's lane schedules it on that day; on a “New” lane
    // it adds a page there.
    if (
      pending &&
      !cancelled &&
      dateProps &&
      Math.hypot(e.clientX - pending.x, e.clientY - pending.y) < 8
    )
      placeOn(pending);
    const current = dragRef.current;
    stopEdgeScroll();
    if (!current) return;
    dragRef.current = null;
    setDrag(null);
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    if (cancelled) return;
    const entry = rowIndex.get(current.rowId);
    if (!entry) return;
    if (!current.moved) {
      if (current.mode === "move") openRow(current.rowId);
      return;
    }
    if (readOnly || !dateProps) return;
    if (current.mode === "link") {
      if (!dependencyProperty) return;
      const under = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const targetId = under?.closest<HTMLElement>("[data-bar]")?.dataset.bar;
      const target = targetId ? rowIndex.get(targetId)?.row : undefined;
      if (!target || target.id === current.rowId) return;
      const existing = Array.isArray(target.values[dependencyProperty.id])
        ? (target.values[dependencyProperty.id] as string[])
        : [];
      if (existing.includes(current.rowId)) return;
      updateValues(target.id, {
        [dependencyProperty.id]: [...existing, current.rowId],
      }).catch(() => toast("That dependency could not be linked", { tone: "error" }));
      return;
    }
    const span = spans.get(current.rowId);
    if (!span || !current.days) return;
    commitDates(entry.row, applyDrag(entry.row, dateProps, current.mode, current.days, tz, span));
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!selected) return;
    if (e.key === "Escape") {
      setSelected(null);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      openRow(selected);
      return;
    }
    if (readOnly || !dateProps || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    const entry = rowIndex.get(selected);
    const span = spans.get(selected);
    if (!entry || !span) return;
    e.preventDefault();
    const step = (e.key === "ArrowLeft" ? -1 : 1) * zoom.snapDays;
    commitDates(
      entry.row,
      applyDrag(entry.row, dateProps, e.shiftKey ? "end" : "move", step, tz, span),
    );
    // Keep a bar moved from the keyboard in view as it walks off the edge.
    const moved = e.target as HTMLElement;
    if (moved.dataset.bar)
      requestAnimationFrame(() => moved.scrollIntoView({ block: "nearest", inline: "nearest" }));
  };

  const toggleGroup = (key: string, collapse: boolean) => {
    if (!view?.group) return;
    const current = view.group.collapsed ?? [];
    updateView({
      group: {
        ...view.group,
        collapsed: collapse ? [...new Set([...current, key])] : current.filter((k) => k !== key),
      },
    });
  };

  /** A new page on `day` (today from the “New” button), in the group it was added under. */
  async function createDated(day: number, groupKey: string | null) {
    if (!dateProps) return;
    const created = await store.createRow({
      ...(groupKey === null ? {} : groupValues(groupProperty, groupKey)),
      [dateProps.dateId]: dateForDay(day),
    });
    if (!created) return;
    const el = scrollRef.current;
    const x = (day - range.start) * dayWidth;
    if (el && (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - panelWidth - 80))
      scrollToDay(day);
    openRow(created.id);
  }

  const startResize = (e: React.PointerEvent<HTMLElement>, columnId: string) => {
    if (readOnly) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = widths[columnId] ?? DEFAULT_COLUMN_WIDTH;
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    let last = startWidth;
    const move = (ev: PointerEvent) => {
      last = Math.max(80, Math.min(600, Math.round(startWidth + ev.clientX - startX)));
      setLiveWidths((prev) => ({ ...(prev ?? {}), [columnId]: last }));
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      updateView({
        options: { tableWidths: { ...(options.tableWidths ?? {}), [columnId]: last } },
      });
      setLiveWidths(null);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };

  if (!database || !view) return null;
  if (!dateProperty || !dateProps)
    return (
      <EmptyState
        compact
        icon={<GanttChart size={16} />}
        title="No date property"
        description="Add a date property to this database to lay its pages out on a timeline."
      />
    );

  const geometryOf = (rowId: string) => {
    const base = spans.get(rowId);
    if (!base) return null;
    const span =
      drag && drag.rowId === rowId && drag.mode !== "link" && drag.moved
        ? previewSpan(base, drag.mode, drag.days)
        : base;
    return { span, ...barRect(span, range.start, dayWidth) };
  };

  const renderLeft = (renderFrom - range.start) * dayWidth;
  const renderWidth = (renderTo - renderFrom) * dayWidth;
  const visibleSlice = items.slice(visible.from, visible.to);
  const lineX = todayX(zoomKey, now, today, range.start);
  const badgeX = (today + 0.5 - range.start) * dayWidth;
  const todayShown = lineX >= renderLeft && lineX <= renderLeft + renderWidth;

  const edges = allEdges.filter((edge) => {
    const a = rowIndex.get(edge.from)?.index ?? -1;
    const b = rowIndex.get(edge.to)?.index ?? -1;
    return (
      a >= 0 &&
      b >= 0 &&
      ((a >= visible.from && a < visible.to) || (b >= visible.from && b < visible.to))
    );
  });

  const barTop = (index: number) => offsets[index]! + (ROW_HEIGHT - BAR_HEIGHT) / 2;
  const draggingRow = drag?.moved ? drag.rowId : null;
  const canToggleTable = !isMobile && !readOnly;
  const toggleTable = () => updateView({ options: { showTable: !showTable } });
  const firstBand = items.findIndex((item) => item.kind !== "row");

  return (
    <div className="flex flex-col">
      <span id={barHintId} hidden>
        {readOnly
          ? "Press Enter to open it."
          : `Press Enter to open it. The left and right arrows move it by ${
              zoom.snapDays === 7 ? "a week" : "a day"
            }; with Shift they move its end.`}
      </span>
      <div className="mb-2 flex items-center justify-end gap-0.5">
        <Popover>
          <Tooltip label="Jump to date">
            <PopoverTrigger asChild>
              <button
                type="button"
                className={cn(iconButtonClass, openTrigger)}
                aria-label="Jump to date"
              >
                <CalendarDays size={16} />
              </button>
            </PopoverTrigger>
          </Tooltip>
          <PopoverContent align="end" className="w-[264px] p-3">
            <Calendar
              month={jumpMonth}
              onMonthChange={setJumpMonth}
              onSelect={(parts) => scrollToDay(dayOf(parts.y, parts.m - 1, parts.d))}
            />
          </PopoverContent>
        </Popover>
        <Menu>
          <Tooltip label="Zoom">
            <MenuTrigger asChild>
              <button
                type="button"
                className={cn(toolbarButtonClass, "gap-1")}
                aria-label={`Zoom: ${zoom.label}`}
              >
                {zoom.label}
                <ChevronDown size={14} className="text-[var(--text-tertiary)]" aria-hidden />
              </button>
            </MenuTrigger>
          </Tooltip>
          <MenuContent align="end" className="w-[180px]">
            <MenuRadioGroup value={zoomKey} onValueChange={(z) => changeZoom(z as ZoomKey)}>
              {ZOOM_ORDER.map((key) => (
                <MenuRadioItem key={key} value={key}>
                  {ZOOMS[key].label}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuContent>
        </Menu>
        <Tooltip label="Earlier">
          <button
            type="button"
            className={iconButtonClass}
            aria-label="Earlier"
            onClick={() => page(-1)}
          >
            <ChevronLeft size={16} />
          </button>
        </Tooltip>
        <Tooltip label="Scroll to today">
          <button type="button" className={toolbarButtonClass} onClick={() => scrollToDay(today)}>
            Today
          </button>
        </Tooltip>
        <Tooltip label="Later">
          <button
            type="button"
            className={iconButtonClass}
            aria-label="Later"
            onClick={() => page(1)}
          >
            <ChevronRight size={16} />
          </button>
        </Tooltip>
        <TimelineSettings
          database={database}
          view={view}
          dateProperty={dateProperty}
          endProperty={endProperty}
          colorProperty={colorProperty}
          dependencyProperty={dependencyProperty}
          zoom={zoomKey}
          showTable={showTable}
          showWeekends={showWeekends}
          tableProps={tableProps}
          onZoom={changeZoom}
          update={(next) => updateView({ options: next })}
        />
      </div>

      <div
        ref={scrollRef}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        tabIndex={-1}
        className="easel-scroll easel-touch-scroll relative overflow-auto overscroll-x-contain border-t border-[var(--border)] bg-[var(--bg-primary)] outline-none"
        style={{ maxHeight: "max(360px, calc(100vh - 240px))" }}
      >
        <div className="relative" style={{ width: panelWidth + contentWidth }}>
          <div
            className="sticky top-0 z-40 flex border-b border-[var(--border)] bg-[var(--bg-primary)]"
            style={{ height: HEADER_HEIGHT }}
          >
            {showTable ? (
              <div
                className="sticky left-0 z-10 flex shrink-0 border-r border-[var(--border)] bg-[var(--bg-primary)]"
                style={{ width: panelWidth }}
              >
                {[{ id: TITLE_COLUMN, name: "Name" }, ...tableProps].map((column) => (
                  <div
                    key={column.id}
                    className="relative flex items-end truncate px-2 pb-1 text-[12px] leading-[20px] text-[var(--text-secondary)]"
                    style={{ width: widths[column.id] }}
                  >
                    <span className="truncate">{column.name}</span>
                    {!readOnly ? (
                      <span
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={`Resize ${column.name}`}
                        className="absolute right-0 top-0 z-10 h-full w-[5px] cursor-col-resize transition-colors hover:bg-[var(--accent)]/40"
                        onPointerDown={(e) => startResize(e, column.id)}
                      />
                    ) : null}
                  </div>
                ))}
                {canToggleTable ? (
                  <TableToggle
                    open
                    onToggle={toggleTable}
                    className="absolute right-1.5 top-1 z-20"
                  />
                ) : null}
              </div>
            ) : canToggleTable ? (
              // Zero-width and sticky, so the » stays at the left edge however far it scrolls.
              <div className="sticky left-0 z-20 w-0 shrink-0">
                <TableToggle
                  open={false}
                  onToggle={toggleTable}
                  className="absolute left-1.5 top-1"
                />
              </div>
            ) : null}
            <TimelineHeader
              width={contentWidth}
              rangeStart={range.start}
              dayWidth={dayWidth}
              topCells={topCells}
              ticks={tickList}
              zoom={zoomKey}
              today={today}
              badgeX={badgeX}
              lineX={todayShown ? lineX : null}
              pinnedStart={pinnedStart}
              stickyLeft={panelWidth + pinOffset}
            />
          </div>

          <div className="relative flex" style={{ height: bodyHeight }}>
            {showTable ? (
              <div
                className="sticky left-0 z-20 shrink-0 border-r border-[var(--border)] bg-[var(--bg-primary)]"
                style={{ width: panelWidth, height: bodyHeight }}
              >
                {visibleSlice.map((item, i) =>
                  item.kind === "row" ? (
                    <PanelRow
                      key={`${visible.from + i}:${item.row.id}`}
                      row={item.row}
                      top={offsets[visible.from + i]!}
                      props={tableProps}
                      widths={widths}
                      readOnly={readOnly}
                      selected={selected === item.row.id}
                      onOpen={openRow}
                      onChange={store.updateValue}
                      onRowsChanged={undated.reload}
                    />
                  ) : null,
                )}
              </div>
            ) : null}

            <div
              ref={laneRef}
              className={cn("relative shrink-0 select-none", ghost && "cursor-pointer")}
              style={{
                width: contentWidth,
                height: bodyHeight,
                touchAction: drag?.moved ? "none" : undefined,
              }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={(e) => finishDrag(e, false)}
              onPointerCancel={(e) => finishDrag(e, true)}
              onPointerLeave={() => ghost && setGhost(null)}
            >
              <Grid
                left={renderLeft}
                width={renderWidth}
                height={bodyHeight}
                rangeStart={range.start}
                dayWidth={dayWidth}
                lines={lines}
                weekends={weekends}
              />
              {visibleSlice.map((item, i) =>
                item.kind === "row" && selected === item.row.id ? (
                  <div
                    key={`sel:${item.row.id}`}
                    className="pointer-events-none absolute bg-[var(--bg-hover)]"
                    style={{
                      left: renderLeft,
                      width: renderWidth,
                      top: offsets[visible.from + i],
                      height: ROW_HEIGHT,
                    }}
                  />
                ) : null,
              )}
              {todayShown ? (
                <div
                  aria-hidden
                  className="pointer-events-none absolute top-0 z-[5] w-px bg-[var(--danger)]"
                  style={{ left: lineX, height: bodyHeight }}
                />
              ) : null}

              {edges.length || (drag?.mode === "link" && drag.moved) ? (
                <svg
                  className="pointer-events-none absolute top-0 z-[6]"
                  style={{
                    left: renderLeft,
                    width: renderWidth,
                    height: bodyHeight,
                    overflow: "visible",
                  }}
                >
                  <defs>
                    {(["ok", "late"] as const).map((kind) => (
                      <marker
                        key={kind}
                        id={`${markerId}-${kind}`}
                        viewBox="0 0 8 8"
                        refX="7"
                        refY="4"
                        markerWidth="7"
                        markerHeight="7"
                        orient="auto"
                      >
                        <path
                          d="M0,0.5 L7.5,4 L0,7.5 z"
                          fill={kind === "late" ? "var(--danger)" : "var(--text-tertiary)"}
                        />
                      </marker>
                    ))}
                  </defs>
                  {edges.map((edge) => {
                    const a = geometryOf(edge.from);
                    const b = geometryOf(edge.to);
                    const ia = rowIndex.get(edge.from)?.index;
                    const ib = rowIndex.get(edge.to)?.index;
                    // An endpoint that is not rendered (filtered out, or deleted) has no line.
                    if (!a || !b || ia === undefined || ib === undefined) return null;
                    const late = a.span.end > b.span.start + 1e-6;
                    return (
                      <path
                        key={`${edge.from}>${edge.to}`}
                        d={connectorPath(
                          a.x + a.width - renderLeft,
                          barTop(ia) + BAR_HEIGHT / 2,
                          b.x - renderLeft - 2,
                          barTop(ib) + BAR_HEIGHT / 2,
                        )}
                        fill="none"
                        stroke={late ? "var(--danger)" : "var(--text-tertiary)"}
                        strokeWidth={1.25}
                        strokeLinejoin="round"
                        markerEnd={`url(#${markerId}-${late ? "late" : "ok"})`}
                      />
                    );
                  })}
                  {drag?.mode === "link" && drag.moved
                    ? (() => {
                        const source = geometryOf(drag.rowId);
                        const index = rowIndex.get(drag.rowId)?.index;
                        if (!source || index === undefined) return null;
                        return (
                          <path
                            d={`M${source.x + source.width - renderLeft},${barTop(index) + BAR_HEIGHT / 2} L${drag.x - renderLeft},${drag.y}`}
                            fill="none"
                            stroke="var(--accent)"
                            strokeWidth={1.5}
                            strokeDasharray="4 3"
                          />
                        );
                      })()
                    : null}
                </svg>
              ) : null}

              {visibleSlice.map((item, i) => {
                if (item.kind !== "row") return null;
                const index = visible.from + i;
                const geometry = geometryOf(item.row.id);
                if (!geometry) {
                  const title = item.row.title || "Untitled";
                  // Without the table beside it, an undated row would be a blank lane: name it at
                  // the left edge (it opens the page), and hovering the lane offers a date to click.
                  const label = showTable ? null : (
                    <div
                      key={`undated:${item.row.id}`}
                      className="pointer-events-none absolute left-0 z-[7]"
                      style={{ top: offsets[index], height: ROW_HEIGHT, width: contentWidth }}
                    >
                      <button
                        type="button"
                        data-undated=""
                        onClick={() => openRow(item.row.id)}
                        className="easel-hover pointer-events-auto sticky left-0 flex h-full max-w-[min(280px,70%)] items-center gap-1.5 rounded-[6px] px-2 text-[14px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] focus-visible:outline-offset-[-2px]"
                        style={{ left: pinOffset }}
                      >
                        <PageIcon icon={item.row.icon} size={14} fallback={false} />
                        <span className="truncate">{title}</span>
                      </button>
                    </div>
                  );
                  if (ghost?.rowId !== item.row.id) return label;
                  return (
                    <Fragment key={`ghost:${item.row.id}`}>
                      {label}
                      <GhostBar
                        x={(ghost.day - range.start) * dayWidth}
                        y={barTop(index)}
                        height={BAR_HEIGHT}
                        dayWidth={dayWidth}
                        label={`Schedule on ${shortDate(ghost.day)}`}
                      />
                    </Fragment>
                  );
                }
                const { x, width, span } = geometry;
                if (
                  (x > renderLeft + renderWidth || x + width < renderLeft) &&
                  draggingRow !== item.row.id
                )
                  return null;
                const dragging = draggingRow === item.row.id;
                return (
                  <Bar
                    key={`${index}:${item.row.id}`}
                    row={item.row}
                    title={item.row.title || "Untitled"}
                    x={x}
                    y={barTop(index)}
                    width={width}
                    color={colors.get(item.row.id) ?? null}
                    selected={selected === item.row.id}
                    dragging={dragging}
                    readOnly={readOnly}
                    linkable={!!dependencyProperty && !readOnly}
                    stickyLeft={panelWidth + pinOffset}
                    dates={datesOf(span)}
                    hintId={barHintId}
                    props={barProps}
                    onSelect={setSelected}
                    onRowsChanged={undated.reload}
                    dragLabel={
                      dragging && drag?.mode !== "link"
                        ? `${spanLabel(span, shortDate)} · ${durationOf(span)}`
                        : null
                    }
                    tooltipBelow={offsets[index]! < 40}
                  />
                );
              })}
              {ghost && ghost.rowId === null ? (
                <GhostBar
                  x={(ghost.day - range.start) * dayWidth}
                  y={ghost.top + (NEW_HEIGHT - 28) / 2}
                  height={28}
                  dayWidth={dayWidth}
                  label={`New on ${shortDate(ghost.day)}`}
                />
              ) : null}
            </div>

            {visibleSlice.map((item, i) => {
              if (item.kind === "row") return null;
              const index = visible.from + i;
              const header = item.kind === "group" || item.kind === "undated-header";
              return (
                <div
                  key={`band:${item.kind}:${"key" in item ? item.key : "groupKey" in item ? item.groupKey : index}`}
                  className={cn(
                    // Clear of the lane (only its controls take the pointer), so the gridlines
                    // and today's line run through it and a click on a “New” lane reaches it.
                    "pointer-events-none absolute left-0 z-30 flex items-center",
                    header && index > firstBand && "border-t border-[var(--border)]",
                  )}
                  style={{
                    top: offsets[index],
                    height: itemHeight(item),
                    width: panelWidth + contentWidth,
                  }}
                >
                  <div
                    className="pointer-events-auto sticky left-0 flex items-center gap-1.5 px-2"
                    style={{ paddingLeft: header ? 4 + pinOffset : 8 + pinOffset }}
                  >
                    {item.kind === "group" ? (
                      <SectionHeader
                        label={item.label}
                        color={item.color}
                        status={groupProperty?.type === "status"}
                        count={item.count}
                        collapsed={item.collapsed}
                        onToggle={() => toggleGroup(item.key, !item.collapsed)}
                      />
                    ) : item.kind === "undated-header" ? (
                      <SectionHeader
                        label="No date"
                        count={item.count}
                        countSuffix={undated.hasMore ? "+" : ""}
                        collapsed={item.collapsed}
                        onToggle={() => setUndatedCollapsed(!item.collapsed)}
                      />
                    ) : item.kind === "more" ? (
                      <LoadMore
                        loading={item.key === "__undated" ? undated.loading : store.loadingMore}
                        onLoad={() =>
                          item.key === "__undated"
                            ? undated.loadMore()
                            : item.key
                              ? store.loadMoreGroup(item.key)
                              : store.loadMore()
                        }
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => void createDated(today, item.groupKey)}
                        className={cn(newRowClass, "h-7 text-[var(--text-tertiary)]")}
                      >
                        <Plus size={14} aria-hidden /> New
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

/** How long a span lasts, for the drag tooltip: “1 day”, “9 days”, or hours on an hour bar. */
function durationOf(span: Span): string {
  const days = span.end - span.start;
  if (days < 1) {
    const hours = Math.max(1, Math.round(days * 24));
    return hours === 1 ? "1 hour" : `${hours} hours`;
  }
  const whole = Math.round(days);
  return whole === 1 ? "1 day" : `${whole} days`;
}

function TableToggle({
  open,
  onToggle,
  className,
}: {
  open: boolean;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <Tooltip label={open ? "Hide table" : "Show table"}>
      <button
        type="button"
        aria-label={open ? "Hide table" : "Show table"}
        aria-expanded={open}
        onClick={onToggle}
        className={cn(iconButtonClass, "h-6 w-6 bg-[var(--bg-primary)]", className)}
      >
        {open ? <ChevronsLeft size={14} /> : <ChevronsRight size={14} />}
      </button>
    </Tooltip>
  );
}

const TimelineHeader = memo(function TimelineHeader({
  width,
  rangeStart,
  dayWidth,
  topCells,
  ticks,
  zoom,
  today,
  badgeX,
  lineX,
  pinnedStart,
  stickyLeft,
}: {
  width: number;
  rangeStart: number;
  dayWidth: number;
  topCells: { start: number; end: number; key: string }[];
  ticks: Tick[];
  zoom: ZoomKey;
  today: number;
  badgeX: number;
  lineX: number | null;
  pinnedStart: number | null;
  stickyLeft: number;
}) {
  const spec = ZOOMS[zoom];
  const badge = cellLabel(spec.bottom === "day" ? "day" : "week", today, zoom);
  return (
    <div className="relative shrink-0" style={{ width }}>
      {topCells.map((cell) => (
        <div
          key={cell.key}
          className="absolute top-0 flex items-end"
          style={{
            left: (cell.start - rangeStart) * dayWidth,
            width: (cell.end - cell.start) * dayWidth,
            height: HEADER_TOP,
            overflow: "clip",
          }}
        >
          {/* Each label sticks to the left edge until its period scrolls away under the next. */}
          <span
            className="sticky truncate px-2 text-[14px] font-medium leading-[22px] text-[var(--text-primary)]"
            style={{ left: stickyLeft }}
          >
            {cell.start === pinnedStart
              ? pinnedLabel(spec.top, cell.start)
              : topLabel(spec.top, cell.start)}
          </span>
        </div>
      ))}
      {ticks.map((tick) =>
        lineX !== null && tickHiddenByToday(tick.x, badgeX, badge.length > 3 ? 40 : 18) ? null : (
          <span
            key={tick.key}
            aria-hidden
            className={cn(
              "absolute whitespace-nowrap text-[12px] tabular-nums leading-[20px] text-[var(--text-secondary)]",
              tick.center ? "-translate-x-1/2" : "pl-2",
            )}
            style={{ left: tick.x, top: HEADER_TOP + (HEADER_BOTTOM - 20) / 2 - 1 }}
          >
            {tick.label}
          </span>
        ),
      )}
      {lineX !== null ? (
        <>
          <span
            title={`Today, ${shortDate(today)}`}
            className="absolute z-[1] flex h-5 min-w-5 -translate-x-1/2 items-center justify-center rounded-full bg-[var(--danger-fill)] px-1 text-[12px] font-semibold tabular-nums text-white"
            style={{ left: badgeX, top: HEADER_TOP + (HEADER_BOTTOM - 20) / 2 - 1 }}
          >
            {badge}
          </span>
          <span
            aria-hidden
            className="absolute z-[1] h-[7px] w-[7px] -translate-x-1/2 rounded-full bg-[var(--danger)]"
            style={{ left: lineX + 0.5, top: HEADER_HEIGHT - 4 }}
          />
        </>
      ) : null}
    </div>
  );
});

/** Weekend shading and gridlines, drawn faintly so the cards stay the loudest thing. */
const Grid = memo(function Grid({
  left,
  width,
  height,
  rangeStart,
  dayWidth,
  lines,
  weekends,
}: {
  left: number;
  width: number;
  height: number;
  rangeStart: number;
  dayWidth: number;
  lines: GridLine[];
  weekends: number[];
}) {
  return (
    <div className="pointer-events-none absolute top-0" style={{ left, width, height }}>
      {weekends.map((day) => (
        <div
          key={`w${day}`}
          className="absolute top-0 bg-[color-mix(in_srgb,var(--bg-secondary)_70%,transparent)]"
          style={{ left: (day - rangeStart) * dayWidth - left, width: dayWidth, height }}
        />
      ))}
      {lines.map((line) => (
        <div
          key={line.key}
          className={cn(
            "absolute top-0 w-px",
            line.strong
              ? "bg-[var(--border)]"
              : "bg-[color-mix(in_srgb,var(--border)_55%,transparent)]",
          )}
          style={{ left: line.x - left, height }}
        />
      ))}
    </div>
  );
});

/** The dashed card under the pointer on an undated row or a “New” lane: click to place it. */
function GhostBar({
  x,
  y,
  height,
  dayWidth,
  label,
}: {
  x: number;
  y: number;
  height: number;
  dayWidth: number;
  label: string;
}) {
  const width = Math.max(dayWidth, 28);
  return (
    <div
      className="pointer-events-none absolute z-[7] flex items-center"
      style={{ left: x, top: y, height }}
    >
      <div
        className="flex h-full items-center justify-center rounded-[6px] border border-dashed border-[var(--border-strong)] bg-[var(--bg-hover)] text-[var(--text-tertiary)]"
        style={{ width }}
      >
        <Plus size={14} aria-hidden />
      </div>
      <span className="ml-2 whitespace-nowrap text-[12px] tabular-nums text-[var(--text-secondary)]">
        {label}
      </span>
    </div>
  );
}

/** A property beside a bar: avatars for people, and the card rendering for everything else. */
function BarProperty({ property, row }: { property: PropertyDTO; row: RowDTO }) {
  const { members } = useDatabase();
  const value = row.values[property.id];
  if (value === null || value === undefined || value === "") return null;
  if (Array.isArray(value) && !value.length) return null;
  if (property.type === "person" && Array.isArray(value)) {
    const people = value.slice(0, 3).map((id) => {
      const member = members.find((m) => m.id === id);
      return { id: String(id), name: member?.name ?? "Unknown", avatarUrl: member?.avatarUrl };
    });
    return (
      <span
        className="flex shrink-0 items-center"
        title={`${property.name}: ${people.map((p) => p.name).join(", ")}`}
      >
        {people.map((p, i) => (
          <Avatar
            key={p.id}
            name={p.name}
            src={p.avatarUrl}
            userId={p.id}
            size={20}
            className={cn(i > 0 && "-ml-1.5 ring-2 ring-[var(--bg-primary)]")}
          />
        ))}
        {value.length > 3 ? (
          <span className="ml-1 text-[12px] text-[var(--text-secondary)]">+{value.length - 3}</span>
        ) : null}
      </span>
    );
  }
  return (
    <span
      title={property.name}
      className="flex min-w-0 max-w-[220px] shrink-0 items-center text-[13px] text-[var(--text-secondary)] [&>*]:min-h-0!"
    >
      <PropertyCell
        property={property}
        row={row}
        value={value}
        readOnly
        variant="card"
        onChange={() => {}}
      />
    </span>
  );
}

const Bar = memo(function Bar({
  row,
  title,
  x,
  y,
  width,
  color,
  selected,
  dragging,
  readOnly,
  linkable,
  stickyLeft,
  dates,
  hintId,
  props,
  onSelect,
  onRowsChanged,
  dragLabel,
  tooltipBelow,
}: {
  row: RowDTO;
  title: string;
  x: number;
  y: number;
  width: number;
  color: string | null;
  selected: boolean;
  dragging: boolean;
  readOnly: boolean;
  linkable: boolean;
  stickyLeft: number;
  dates: string;
  hintId: string;
  props: PropertyDTO[];
  onSelect: (rowId: string | null) => void;
  onRowsChanged: () => void;
  dragLabel: string | null;
  tooltipBelow: boolean;
}) {
  const rowId = row.id;
  const icon = row.icon;
  // Notion keeps a card the length of its dates and truncates its title inside; only a card
  // too narrow for a few letters puts its title beside it (an empty card reads as broken).
  const inside = width >= Math.min(72, title.length * 7.4 + (icon ? 46 : 26));
  const handle = "absolute top-0 z-[1] h-full w-[7px] cursor-ew-resize";
  const shown = props.filter((p) => {
    const value = row.values[p.id];
    return !(
      value === null ||
      value === undefined ||
      value === "" ||
      (Array.isArray(value) && !value.length)
    );
  });
  return (
    // A press on a touch screen starts a drag here, so the menu is right-click only.
    <RowContextMenu rowId={rowId} onChanged={onRowsChanged} longPress={false}>
      <div
        data-bar={rowId}
        // A tab stop of its own: focus selects it, and the lane's keys (Enter, arrows) act on it.
        role="button"
        tabIndex={0}
        aria-label={`${title}, ${dates}`}
        aria-describedby={hintId}
        onFocus={() => onSelect(rowId)}
        onBlur={(e) => {
          if (!(e.relatedTarget as HTMLElement | null)?.closest?.("[data-bar]")) onSelect(null);
        }}
        className={cn(
          "group/bar absolute z-10 rounded-[6px] focus-visible:outline-none",
          !readOnly && "touch-none",
          dragging && "z-20",
        )}
        style={{ left: x, top: y, width, height: BAR_HEIGHT }}
      >
        <div
          // The shadow is a class, not an inline style, so the selection ring can sit on top of it.
          className={cn(
            "flex h-full items-center rounded-[6px] text-[14px] font-medium transition-shadow",
            readOnly ? "cursor-pointer" : dragging ? "cursor-grabbing" : "cursor-grab",
            dragging
              ? "shadow-[var(--shadow-card-hover)]"
              : "shadow-[var(--shadow-card)] hover:shadow-[var(--shadow-card-hover)]",
            (selected || dragging) && "ring-2 ring-[var(--accent-ring)]",
          )}
          style={{
            background: color ? chipVar(color) : "var(--timeline-bar, var(--bg-primary))",
            color: color ? chipTextVar(color) : "var(--text-primary)",
            overflow: "clip",
          }}
        >
          {!readOnly ? <span data-handle="start" className={cn(handle, "left-0")} /> : null}
          {inside ? (
            <span
              className="sticky flex min-w-0 items-center gap-1.5 truncate px-2.5"
              style={{ left: stickyLeft }}
            >
              {icon ? <PageIcon icon={icon} size={16} fallback={false} /> : null}
              <span className="truncate">{title}</span>
            </span>
          ) : null}
          {inside && width >= 150 && !dragging ? (
            // Pointer only (the bar itself opens with Enter); pressed, it opens without a drag. It
            // floats over the card's end, so while hidden it takes no room from the title.
            <span
              data-open=""
              aria-hidden
              className="absolute right-2 top-1/2 flex h-[22px] -translate-y-1/2 cursor-pointer items-center gap-1 rounded-[6px] bg-[var(--bg-primary)] px-1.5 text-[12px] font-medium text-[var(--text-secondary)] opacity-0 shadow-[var(--shadow-card)] transition-opacity hover:text-[var(--text-primary)] group-hover/bar:opacity-100 [@media(pointer:coarse)]:hidden"
            >
              <Maximize2 size={14} aria-hidden /> Open
            </span>
          ) : null}
          {!readOnly ? <span data-handle="end" className={cn(handle, "right-0")} /> : null}
        </div>
        {!inside || shown.length ? (
          <span
            className="pointer-events-none absolute top-0 flex h-full items-center gap-2 whitespace-nowrap"
            style={{ left: width + (linkable ? 18 : 10) }}
          >
            {!inside ? (
              <span className="flex items-center gap-1.5 text-[14px] font-medium text-[var(--text-primary)]">
                {icon ? <PageIcon icon={icon} size={16} fallback={false} /> : null}
                {title}
              </span>
            ) : null}
            {shown.map((p) => (
              <BarProperty key={p.id} property={p} row={row} />
            ))}
          </span>
        ) : null}
        {linkable ? (
          <span
            data-handle="link"
            className="absolute top-1/2 z-[2] flex h-3 w-3 -translate-y-1/2 cursor-crosshair items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-primary)] opacity-0 transition-opacity hover:border-[var(--accent)] group-hover/bar:opacity-100 group-focus-within/bar:opacity-100 [@media(pointer:coarse)]:opacity-100"
            style={{ left: width + 3 }}
          />
        ) : null}
        {dragLabel ? (
          <span
            role="status"
            className={cn(
              "pointer-events-none absolute left-0 z-30 whitespace-nowrap rounded-[6px] bg-[var(--bg-tooltip)] px-2 py-1 text-[12px] font-medium tabular-nums text-white shadow-[var(--shadow-popover)]",
              tooltipBelow ? "top-[calc(100%+6px)]" : "bottom-[calc(100%+6px)]",
            )}
          >
            {dragLabel}
          </span>
        ) : null}
      </div>
    </RowContextMenu>
  );
});

const PanelRow = memo(function PanelRow({
  row,
  top,
  props,
  widths,
  readOnly,
  selected,
  onOpen,
  onChange,
  onRowsChanged,
}: {
  row: RowDTO;
  top: number;
  props: PropertyDTO[];
  widths: Record<string, number>;
  readOnly: boolean;
  selected: boolean;
  onOpen: (id: string) => void;
  onChange: (pageId: string, propertyId: string, value: unknown) => Promise<void>;
  onRowsChanged: () => void;
}) {
  return (
    <RowContextMenu rowId={row.id} onChanged={onRowsChanged}>
      <div
        className={cn(
          "absolute left-0 flex w-full items-center border-b border-[var(--border)] data-[state=open]:bg-[var(--bg-hover)]",
          selected && "bg-[var(--bg-hover)]",
        )}
        style={{ top, height: ROW_HEIGHT }}
      >
        <button
          type="button"
          onClick={() => onOpen(row.id)}
          className="easel-hover flex h-full shrink-0 items-center gap-1.5 px-2 text-left hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)]"
          style={{ width: widths[TITLE_COLUMN] }}
        >
          <PageIcon icon={row.icon} size={16} fallback={false} className="shrink-0" />
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-[14px] font-medium",
              !row.title && "text-[var(--text-tertiary)]",
            )}
          >
            {row.title || "Untitled"}
          </span>
        </button>
        {props.map((p) => (
          <div
            key={p.id}
            className="flex h-full shrink-0 items-center overflow-hidden border-l border-[var(--border)] px-2 text-[14px]"
            style={{ width: widths[p.id] }}
          >
            <PropertyCell
              property={p}
              row={row}
              value={row.values[p.id]}
              readOnly={readOnly}
              variant="card"
              onChange={(value) => void onChange(row.id, p.id, value).catch(() => {})}
            />
          </div>
        ))}
      </div>
    </RowContextMenu>
  );
});

/**
 * A group's header row, as in Notion's timeline: a disclosure triangle, the group's colour (a
 * select or status chip) or its name underlined with dots, and how many pages it holds.
 */
function SectionHeader({
  label,
  color,
  status,
  count,
  countSuffix = "",
  collapsed,
  onToggle,
}: {
  label: string;
  color?: string;
  status?: boolean;
  count: number;
  countSuffix?: string;
  collapsed: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        aria-label={collapsed ? `Expand ${label}` : `Collapse ${label}`}
        className="easel-hover easel-press flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)]"
      >
        <span className="easel-chevron flex" data-open={!collapsed}>
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
            <path d="M3 1.5 L7.5 5 L3 8.5 Z" fill="currentColor" />
          </svg>
        </span>
      </button>
      {color || status ? (
        <GroupLabel label={label} color={color} status={status} />
      ) : (
        <span className="min-w-0 truncate text-[14px] font-medium text-[var(--text-primary)] underline decoration-[var(--text-quaternary)] decoration-dotted decoration-1 underline-offset-[5px]">
          {label}
        </span>
      )}
      <GroupCount count={count} suffix={countSuffix} />
    </>
  );
}
