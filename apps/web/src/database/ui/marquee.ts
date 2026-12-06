import { indexAt } from "../views/table/virtual";

export type Point = { x: number; y: number };
export type Rect = { left: number; top: number; right: number; bottom: number };
export type Span = { start: number; end: number };
export type MarqueeMode = "replace" | "add" | "toggle";

export const MARQUEE_THRESHOLD = 4;
export const MARQUEE_EDGE = 2;
export const MARQUEE_REACH = 16;

export function rectFromPoints(a: Point, b: Point): Rect {
  return {
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    right: Math.max(a.x, b.x),
    bottom: Math.max(a.y, b.y),
  };
}

export const intersects = (a: Rect, b: Rect): boolean =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

export const passedThreshold = (origin: Point, point: Point, threshold = MARQUEE_THRESHOLD) =>
  Math.hypot(point.x - origin.x, point.y - origin.y) > threshold;

const edgeOf = (size: number, edge: number) => Math.min(edge, size / 4);

/**
 * A rectangle drawn entirely in the margin beside some content is stretched just
 * far enough to reach it, so a drag down the gutter selects the rows beside it.
 */
export function reach(rect: Rect, bounds: { left: number; right: number }): Rect {
  if (rect.right <= bounds.left) return { ...rect, right: bounds.left + MARQUEE_REACH };
  if (rect.left >= bounds.right) return { ...rect, left: bounds.right - MARQUEE_REACH };
  return rect;
}

/**
 * The items of a virtualised list that a vertical band covers, from the list's
 * prefix offsets alone, so rows that are not mounted are still found. An item
 * the band only grazes (by less than `edge` pixels) is left out.
 */
export function spanInBand(
  offsets: ArrayLike<number>,
  top: number,
  bottom: number,
  edge = MARQUEE_EDGE,
): Span {
  const count = offsets.length - 1;
  if (count <= 0 || bottom <= top) return { start: 0, end: 0 };
  const total = offsets[count]!;
  if (bottom <= 0 || top >= total) return { start: 0, end: 0 };
  const size = (i: number) => offsets[i + 1]! - offsets[i]!;
  let start = indexAt(offsets, Math.max(0, top));
  if (offsets[start + 1]! - edgeOf(size(start), edge) <= top) start++;
  const last = indexAt(offsets, Math.min(total, bottom));
  const end = offsets[last]! + edgeOf(size(last), edge) < bottom ? last + 1 : last;
  return end > start ? { start, end } : { start: 0, end: 0 };
}

/** Ids of the boxes a rectangle covers by more than a sliver. */
export function pickRects(
  items: readonly { id: string; rect: Rect }[],
  area: Rect,
  edge = MARQUEE_EDGE,
): string[] {
  const out: string[] = [];
  for (const { id, rect } of items) {
    const dx = edgeOf(rect.right - rect.left, edge);
    const dy = edgeOf(rect.bottom - rect.top, edge);
    if (
      intersects(area, {
        left: rect.left + dx,
        right: rect.right - dx,
        top: rect.top + dy,
        bottom: rect.bottom - dy,
      })
    )
      out.push(id);
  }
  return out;
}

export const modeOf = (event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) =>
  (event.metaKey || event.ctrlKey ? "toggle" : event.shiftKey ? "add" : "replace") as MarqueeMode;

/**
 * The selection while a rectangle is drawn: it replaces what was selected,
 * adds to it with Shift, or flips the covered rows with Cmd/Ctrl.
 */
export function combineSelection(
  base: ReadonlySet<string>,
  hits: readonly string[],
  mode: MarqueeMode,
): Set<string> {
  if (mode === "replace") return new Set(hits);
  const next = new Set(base);
  for (const id of hits) {
    if (mode === "toggle" && base.has(id)) next.delete(id);
    else next.add(id);
  }
  return next;
}

export function sameSelection(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

/** Ids from `order` in the selection, in display order. */
export const orderedSelection = (order: readonly string[], selected: ReadonlySet<string>) =>
  selected.size ? order.filter((id) => selected.has(id)) : [];

/**
 * Pixels to scroll this frame while the pointer is near (or past) one edge of
 * a viewport, faster the closer it gets.
 */
export function autoScrollStep(pos: number, start: number, end: number, zone = 48, max = 20) {
  const edge = Math.max(1, Math.min(zone, (end - start) / 3));
  if (pos < start + edge) return -Math.ceil(max * Math.min(1, (start + edge - pos) / edge));
  if (pos > end - edge) return Math.ceil(max * Math.min(1, (pos - end + edge) / edge));
  return 0;
}

/** The part of `rect` inside `clip`, or null when they do not overlap. */
export function clipRect(rect: Rect, clip: Rect): Rect | null {
  const out = {
    left: Math.max(rect.left, clip.left),
    top: Math.max(rect.top, clip.top),
    right: Math.min(rect.right, clip.right),
    bottom: Math.min(rect.bottom, clip.bottom),
  };
  return out.right > out.left && out.bottom > out.top ? out : null;
}
