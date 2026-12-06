import { useSyncExternalStore } from "react";
import type { AiSuggestedEdit } from "./types";

/**
 * Suggested edits waiting for a decision, per page. The agent puts them here when it proposes
 * changes ("suggest" stream events); the editor on that page shows each one in place and
 * removes it when the person accepts or rejects it. Kept in memory only: a suggestion nobody
 * acted on is not worth restoring after a reload.
 */

export type SuggestionSet = {
  /** The `suggest` event's id. */
  id: string;
  pageId: string;
  /** Who is proposing: "Easel Agent" or a custom agent's name. */
  source: string;
  edits: AiSuggestedEdit[];
  createdAt: number;
};

type State = Map<string, SuggestionSet[]>;

let state: State = new Map();
const listeners = new Set<() => void>();
const EMPTY: SuggestionSet[] = [];

const commit = (next: State) => {
  state = next;
  for (const listener of listeners) listener();
};

export function addSuggestions(set: SuggestionSet): void {
  if (!set.edits.length) return;
  const next = new Map(state);
  next.set(set.pageId, [...(next.get(set.pageId) ?? []).filter((s) => s.id !== set.id), set]);
  commit(next);
}

/** Drops one edit once it has been accepted or rejected; an emptied set goes with it. */
export function resolveSuggestion(pageId: string, setId: string, editId: string): void {
  const sets = state.get(pageId);
  if (!sets) return;
  const next = new Map(state);
  const remaining = sets
    .map((s) => (s.id === setId ? { ...s, edits: s.edits.filter((e) => e.id !== editId) } : s))
    .filter((s) => s.edits.length);
  if (remaining.length) next.set(pageId, remaining);
  else next.delete(pageId);
  commit(next);
}

export function clearSuggestions(pageId: string, setId?: string): void {
  if (!state.has(pageId)) return;
  const next = new Map(state);
  const remaining = setId ? (next.get(pageId) ?? []).filter((s) => s.id !== setId) : [];
  if (remaining.length) next.set(pageId, remaining);
  else next.delete(pageId);
  commit(next);
}

export const getSuggestions = (pageId: string): SuggestionSet[] => state.get(pageId) ?? EMPTY;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The suggestion sets waiting on a page, oldest first. */
export function useSuggestions(pageId: string | null | undefined): SuggestionSet[] {
  return useSyncExternalStore(
    subscribe,
    () => (pageId ? (state.get(pageId) ?? EMPTY) : EMPTY),
    () => EMPTY,
  );
}
