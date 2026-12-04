import type { RowDTO } from "../../types";
import { type DateLike, dayPosition, isAllDay, isoForDay, shiftIso } from "./dates";

export type Span = { start: number; end: number; allDay: boolean };

export type DateProps = { dateId: string; endId: string | null };

export const readDate = (value: unknown): DateLike | null => {
  if (!value) return null;
  if (typeof value === "string") return { start: value };
  if (typeof value === "object" && typeof (value as DateLike).start === "string")
    return value as DateLike;
  return null;
};

function endOf(row: RowDTO, props: DateProps): { iso: string; allDay: boolean } | null {
  const main = readDate(row.values[props.dateId]);
  if (props.endId) {
    const other = readDate(row.values[props.endId]);
    const iso = other?.end ?? other?.start;
    if (iso) return { iso, allDay: isAllDay(other) };
    return null;
  }
  return main?.end ? { iso: main.end, allDay: isAllDay(main) } : null;
}

export function spanOf(
  row: RowDTO,
  props: DateProps,
  tz: string | null,
  exactTime: boolean,
): Span | null {
  const main = readDate(row.values[props.dateId]);
  if (!main?.start || Number.isNaN(Date.parse(main.start))) return null;
  const allDay = isAllDay(main);
  const start = dayPosition(main.start, allDay, tz);
  const endInfo = endOf(row, props);
  const endPos =
    endInfo && !Number.isNaN(Date.parse(endInfo.iso))
      ? dayPosition(endInfo.iso, endInfo.allDay, tz)
      : null;
  if (!allDay && exactTime) {
    const end = endPos !== null && endPos > start ? endPos : start + 1 / 24;
    return { start, end, allDay };
  }
  const first = Math.floor(start);
  const last = endPos !== null ? Math.max(first, Math.floor(endPos)) : first;
  return { start: first, end: last + 1, allDay };
}

export const MIN_BAR_PX = 10;

export function barRect(span: Span, rangeStart: number, dayWidth: number) {
  const x = (span.start - rangeStart) * dayWidth;
  const width = Math.max(MIN_BAR_PX, (span.end - span.start) * dayWidth);
  return { x, width };
}

export type DragMode = "move" | "start" | "end";

export function previewSpan(span: Span, mode: DragMode, days: number): Span {
  if (!days) return span;
  const minLength = Math.min(1, span.end - span.start);
  if (mode === "move") return { ...span, start: span.start + days, end: span.end + days };
  if (mode === "start")
    return { ...span, start: Math.min(span.start + days, span.end - minLength) };
  return { ...span, end: Math.max(span.end + days, span.start + minLength) };
}

export function clampDays(span: Span, mode: DragMode, days: number): number {
  if (mode === "move" || !days) return days;
  const length = Math.round(span.end - span.start);
  if (mode === "start") return Math.min(days, Math.max(0, length - 1));
  return Math.max(days, -Math.max(0, length - 1));
}

export function applyDrag(
  row: RowDTO,
  props: DateProps,
  mode: DragMode,
  rawDays: number,
  tz: string | null,
  span: Span,
): Record<string, unknown> | null {
  const main = readDate(row.values[props.dateId]);
  if (!main?.start) return null;
  const days = clampDays(span, mode, rawDays);
  if (!days) return null;
  const allDay = isAllDay(main);
  const shift = (iso: string, all: boolean) => shiftIso(iso, all, days, tz);
  const base = row.values[props.dateId] as Record<string, unknown>;
  const mainObject = typeof base === "object" && base ? base : { start: main.start };
  const patch: Record<string, unknown> = {};

  if (mode === "move") {
    patch[props.dateId] = {
      ...mainObject,
      start: shift(main.start, allDay),
      ...(main.end ? { end: shift(main.end, allDay) } : {}),
    };
    if (props.endId) {
      const other = readDate(row.values[props.endId]);
      if (other?.start) {
        const otherAll = isAllDay(other);
        patch[props.endId] = {
          ...(row.values[props.endId] as object),
          start: shift(other.start, otherAll),
          ...(other.end ? { end: shift(other.end, otherAll) } : {}),
        };
      }
    }
    return patch;
  }

  if (mode === "start") {
    const nextStart = shift(main.start, allDay);
    const keepsEnd = props.endId ? null : (main.end ?? main.start);
    patch[props.dateId] = {
      ...mainObject,
      start: nextStart,
      ...(keepsEnd ? { end: keepsEnd } : {}),
    };
    return patch;
  }

  if (props.endId) {
    const other = readDate(row.values[props.endId]);
    if (other?.start) {
      const otherAll = isAllDay(other);
      patch[props.endId] = other.end
        ? { ...(row.values[props.endId] as object), end: shift(other.end, otherAll) }
        : { ...(row.values[props.endId] as object), start: shift(other.start, otherAll) };
    } else {
      patch[props.endId] = { start: shift(main.start, allDay), hasTime: !allDay };
    }
    return patch;
  }
  const nextEnd = shift(main.end ?? main.start, allDay);
  const collapses =
    allDay &&
    Math.floor(Date.parse(nextEnd) / 86400000) <= Math.floor(Date.parse(main.start) / 86400000);
  patch[props.dateId] = { ...mainObject, end: collapses ? null : nextEnd };
  return patch;
}

/** A span's first and last day as a bar's label and drag tooltip read them: “Nov 18 → Nov 22”. */
export function spanDays(span: Span): { first: number; last: number } {
  const first = Math.floor(span.start);
  return { first, last: Math.max(first, Math.ceil(span.end) - 1) };
}

export function spanLabel(span: Span, format: (day: number) => string, joiner = " → "): string {
  const { first, last } = spanDays(span);
  return last > first ? `${format(first)}${joiner}${format(last)}` : format(first);
}

export function dateForDay(day: number): Record<string, unknown> {
  return { start: isoForDay(day), hasTime: false };
}

export type Item =
  | { kind: "group"; key: string; label: string; color?: string; count: number; collapsed: boolean }
  | { kind: "row"; row: RowDTO }
  | { kind: "more"; key: string }
  | { kind: "undated-header"; count: number; collapsed: boolean }
  /** “+ New” at the end of a group (its key) or of an ungrouped timeline (null). */
  | { kind: "new"; groupKey: string | null };

/** A lane: a 36px card with 5px of air above and below, as in Notion. */
export const ROW_HEIGHT = 46;
export const BAR_HEIGHT = 36;
export const GROUP_HEIGHT = 44;
export const NEW_HEIGHT = 36;

export const itemHeight = (item: Item) =>
  item.kind === "group" || item.kind === "undated-header"
    ? GROUP_HEIGHT
    : item.kind === "new"
      ? NEW_HEIGHT
      : ROW_HEIGHT;

export function offsetsOf(items: Item[]): number[] {
  const out = new Array<number>(items.length + 1);
  out[0] = 0;
  for (let i = 0; i < items.length; i++) out[i + 1] = out[i]! + itemHeight(items[i]!);
  return out;
}

export function indexAt(offsets: number[], y: number): number {
  const n = offsets.length - 1;
  if (n <= 0 || y < 0) return -1;
  if (y >= offsets[n]!) return -1;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid]! <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function visibleItems(
  offsets: number[],
  top: number,
  bottom: number,
  overscan = 8,
): { from: number; to: number } {
  const n = offsets.length - 1;
  if (n <= 0) return { from: 0, to: 0 };
  const first = indexAt(offsets, Math.max(0, top));
  const lastIndex = indexAt(offsets, Math.max(0, bottom));
  const from = Math.max(0, (first < 0 ? n : first) - overscan);
  const to = Math.min(n, (lastIndex < 0 ? n - 1 : lastIndex) + 1 + overscan);
  return { from: Math.min(from, to), to };
}

export function visibleColumns(
  scrollLeft: number,
  viewportWidth: number,
  rangeStart: number,
  dayWidth: number,
  overscanPx = viewportWidth,
): { from: number; to: number } {
  const from = rangeStart + Math.floor((scrollLeft - overscanPx) / dayWidth);
  const to = rangeStart + Math.ceil((scrollLeft + viewportWidth + overscanPx) / dayWidth);
  return { from, to };
}

export type Edge = { from: string; to: string };

export function dependencyEdges(rows: RowDTO[], propertyId: string): Edge[] {
  const ids = new Set(rows.map((r) => r.id));
  const out: Edge[] = [];
  for (const row of rows) {
    const value = row.values[propertyId];
    if (!Array.isArray(value)) continue;
    for (const blocker of value) {
      const id = String(blocker);
      if (id !== row.id && ids.has(id)) out.push({ from: id, to: row.id });
    }
  }
  return out;
}

export function connectorPath(x1: number, y1: number, x2: number, y2: number): string {
  const gap = 10;
  if (x2 - x1 >= gap * 2) {
    const mx = x1 + gap;
    return `M${x1},${y1} H${mx} V${y2} H${x2}`;
  }
  const ym = y1 + (y2 - y1) / 2;
  return `M${x1},${y1} H${x1 + gap} V${ym} H${x2 - gap} V${y2} H${x2}`;
}
