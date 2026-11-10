import type { Room } from "./room";

/**
 * Cursor payload convention for grids. A plain JSON object, so each surface can choose what
 * it sends: `x`/`y` are the pointer in the container's content pixels, `cell` is the selected
 * (or edited) table cell, `rows` the selected cards or rows.
 */
export type GridCursor = {
  /**
   * Which view the pointer coordinates belong to. One room covers a whole database, and a
   * position in one view's layout means nothing in another's, so pointers are only drawn for
   * peers on the same view. Selections are by row id and are shown wherever that row is.
   */
  viewId?: string;
  x?: number;
  y?: number;
  cell?: { rowId: string; fieldId: string };
  rows?: string[];
  /** The cell or card is being edited rather than just selected. */
  editing?: boolean;
  /** A block of cells selected together: every cell of these rows in these fields. */
  range?: { rows: string[]; fields: string[] };
  /**
   * A card being dragged. `x`/`y` are its top-left corner in the same content coordinates as
   * the pointer, sent while the drag is in flight so others see the card move, not just land.
   */
  drag?: { rowId: string; title: string; x: number; y: number; w: number; h: number };
};

/**
 * A view may scroll sideways inside the surface (a wide table, a board's columns). It marks
 * that element `data-collab-scroller`, and positions are shared in its content coordinates:
 * the sender adds its own scroll offset and each receiver takes theirs away, so a pointer
 * stays on the same card or column however differently two people have scrolled.
 */
export function innerScroll(container: HTMLElement): { x: number; y: number } {
  const scroller = container.querySelector<HTMLElement>("[data-collab-scroller]");
  return scroller ? { x: scroller.scrollLeft, y: scroller.scrollTop } : { x: 0, y: 0 };
}

/**
 * `room.setCursor` replaces the whole cursor, but the pointer and the selection are produced
 * by different components. A writer merges them: `patch({ x, y })` and `patch({ cell })` each
 * change only their own keys, and `undefined` removes a key. One writer state per room.
 */
const state = new WeakMap<object, Record<string, unknown>>();

export function patchCursor<C extends object = GridCursor>(room: Room<C>, patch: Partial<C>): void {
  const key = room.setCursor as unknown as object;
  const next = { ...(state.get(key) ?? {}), ...patch } as Record<string, unknown>;
  for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
  state.set(key, next);
  room.setCursor(Object.keys(next).length ? (next as unknown as C) : null);
}

export function clearCursor<C extends object = GridCursor>(room: Room<C>): void {
  state.delete(room.setCursor as unknown as object);
  room.setCursor(null);
}
