"use client";

import { useSyncExternalStore } from "react";

/**
 * What AI is doing to a database right now, as the view draws it (docs/ai.md, "Autofill and
 * describing rows"): cells waiting for autofill shimmer; values that just arrived, and rows just
 * described into being, cascade in top to bottom; rows still being written show as ghosts. Fed
 * by the room's live updates (`meta.ai`, from src/server/ai/live-rows.ts) and by the requests
 * this tab made. Nothing here is stored: it is all a few seconds long.
 */

type Ghosts = { count: number; label: string; since: number };

type State = {
  /** `rowId:propertyId` → when it started waiting. */
  pending: Map<string, number>;
  /** `rowId:propertyId` → its place in the cascade it arrived with. */
  revealed: Map<string, number>;
  /** Row id → its place in the cascade of rows that arrived together. */
  arriving: Map<string, number>;
  /** Request id → rows being written for it. */
  ghosts: Map<string, Ghosts>;
};

const states = new Map<string, State>();
const listeners = new Set<() => void>();
let version = 0;

const stateOf = (databaseId: string): State => {
  let state = states.get(databaseId);
  if (!state) {
    state = { pending: new Map(), revealed: new Map(), arriving: new Map(), ghosts: new Map() };
    states.set(databaseId, state);
  }
  return state;
};

const notify = () => {
  version++;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** How long the cascade's last step stays marked (its animation plays well within this). */
const REVEAL_MS = 2400;
/** A cell or ghost nobody settled in this long gives up: the job failed or the update was lost. */
export const GIVE_UP_MS = 90_000;

const cellKey = (rowId: string, propertyId: string) => `${rowId}:${propertyId}`;

export function markFilling(databaseId: string, rowIds: string[], propertyIds: string[]): void {
  const state = stateOf(databaseId);
  const now = Date.now();
  for (const row of rowIds)
    for (const property of propertyIds) state.pending.set(cellKey(row, property), now);
  notify();
}

export function addGhosts(databaseId: string, requestId: string, count: number, label: string) {
  stateOf(databaseId).ghosts.set(requestId, { count, label, since: Date.now() });
  notify();
}

export function dropGhosts(databaseId: string, requestId: string) {
  if (stateOf(databaseId).ghosts.delete(requestId)) notify();
}

/** Cells that arrived together cascade down in the order they're on screen. */
export function revealCells(
  databaseId: string,
  cells: { rowId: string; propertyId: string }[],
  order: (rowId: string) => number,
): void {
  if (!cells.length) return;
  const state = stateOf(databaseId);
  const sorted = [...cells].sort((a, b) => order(a.rowId) - order(b.rowId));
  const rowsSeen = new Map<string, number>();
  for (const cell of sorted) {
    const step = rowsSeen.get(cell.rowId) ?? rowsSeen.size;
    rowsSeen.set(cell.rowId, step);
    const key = cellKey(cell.rowId, cell.propertyId);
    state.pending.delete(key);
    state.revealed.set(key, step);
  }
  notify();
  setTimeout(
    () => {
      for (const cell of sorted) state.revealed.delete(cellKey(cell.rowId, cell.propertyId));
      notify();
    },
    REVEAL_MS + rowsSeen.size * 80,
  );
}

/** Cells that stopped waiting without a new value (nothing to fill, or it failed). */
export function settleCells(databaseId: string, rowIds: string[], propertyIds: string[]): void {
  const state = stateOf(databaseId);
  let changed = false;
  for (const row of rowIds)
    for (const property of propertyIds)
      changed = state.pending.delete(cellKey(row, property)) || changed;
  if (changed) notify();
}

/** Every cell still waiting on these properties: the fill finished. */
export function settleProperties(databaseId: string, propertyIds: string[]): void {
  const state = stateOf(databaseId);
  const wanted = new Set(propertyIds);
  let changed = false;
  for (const key of [...state.pending.keys()])
    if (wanted.has(key.slice(key.indexOf(":") + 1))) changed = state.pending.delete(key) || changed;
  if (changed) notify();
}

export function arriveRows(databaseId: string, rowIds: string[]): void {
  if (!rowIds.length) return;
  const state = stateOf(databaseId);
  rowIds.forEach((id, step) => state.arriving.set(id, step));
  notify();
  setTimeout(
    () => {
      for (const id of rowIds) state.arriving.delete(id);
      notify();
    },
    REVEAL_MS + rowIds.length * 90,
  );
}

/** Drops anything that has waited too long; returns whether something did. */
export function expire(databaseId: string): boolean {
  const state = stateOf(databaseId);
  const cutoff = Date.now() - GIVE_UP_MS;
  let changed = false;
  for (const [key, since] of state.pending)
    if (since < cutoff) changed = state.pending.delete(key) || changed;
  for (const [key, ghost] of state.ghosts)
    if (ghost.since < cutoff) changed = state.ghosts.delete(key) || changed;
  if (changed) notify();
  return changed;
}

export const isBusy = (databaseId: string) => {
  const state = states.get(databaseId);
  return !!state && (state.pending.size > 0 || state.ghosts.size > 0);
};

/** "pending", a cascade step, or null: what a cell should look like. */
export function useCellAi(databaseId: string | undefined, rowId: string, propertyId: string) {
  return useSyncExternalStore(
    subscribe,
    () => {
      const state = databaseId ? states.get(databaseId) : undefined;
      if (!state) return null;
      const key = cellKey(rowId, propertyId);
      if (state.pending.has(key)) return "pending" as const;
      return state.revealed.get(key) ?? null;
    },
    () => null,
  );
}

/** A cascade step while the row is arriving, else null. */
export function useRowArrival(databaseId: string | undefined, rowId: string) {
  return useSyncExternalStore(
    subscribe,
    () => (databaseId ? (states.get(databaseId)?.arriving.get(rowId) ?? null) : null),
    () => null,
  );
}

const NO_GHOSTS: Ghosts[] = [];
const ghostCache = new Map<string, { version: number; list: Ghosts[] }>();

export function useGhosts(databaseId: string | undefined): Ghosts[] {
  return useSyncExternalStore(
    subscribe,
    () => {
      if (!databaseId) return NO_GHOSTS;
      const cached = ghostCache.get(databaseId);
      if (cached?.version === version) return cached.list;
      const ghosts = states.get(databaseId)?.ghosts;
      const list = ghosts?.size ? [...ghosts.values()] : NO_GHOSTS;
      ghostCache.set(databaseId, { version, list });
      return list;
    },
    () => NO_GHOSTS,
  );
}

/** How many rows a description most likely asks for ("three tasks", "5 ideas"), else 2. */
export function guessCount(description: string): number {
  const words: Record<string, number> = {
    one: 1,
    a: 1,
    an: 1,
    two: 2,
    couple: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
    few: 3,
    several: 4,
    dozen: 12,
  };
  const match = description
    .toLowerCase()
    .match(
      /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|couple|few|several|dozen)\b/,
    );
  if (!match)
    return description.split(/\n+/).filter((l) => l.trim()).length > 1
      ? Math.min(8, description.split(/\n+/).filter((l) => l.trim()).length)
      : 2;
  const n = Number(match[1]) || words[match[1]!] || 2;
  return Math.max(1, Math.min(8, n));
}
