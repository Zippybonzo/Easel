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
};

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
