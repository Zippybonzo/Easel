"use client";

import { useRef, useSyncExternalStore } from "react";

/**
 * A page that just moved, came back from Trash or became a favourite glows once where it now
 * sits in the sidebar, so the eye finds it (`data-landed` on the row, src/ui/styles/sidebar.css).
 */
export type Landing = "moved" | "restored" | "favorite";

type Entry = { how: Landing; at: number; inPlace: boolean };

const landed = new Map<string, Entry>();
const listeners = new Set<() => void>();
const LANDED_MS = 1600;

const emit = () => {
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * `inPlace`: the row is already where it landed (the tree was refreshed first), so the row on
 * screen glows. Otherwise only a row that appears from now on does, never the one still showing
 * the old place while the tree catches up.
 */
export function markLanded(id: string, how: Landing, { inPlace = false } = {}) {
  // Marked again on the way (the move, then the refresh after it): keep the first moment, so a
  // row that appeared in between still counts as where it landed.
  const previous = landed.get(id);
  const at = previous?.how === how ? previous.at : performance.now();
  const entry: Entry = { how, at, inPlace: inPlace || (previous?.how === how && previous.inPlace) };
  landed.set(id, entry);
  emit();
  setTimeout(() => {
    if (landed.get(id) !== entry) return;
    landed.delete(id);
    emit();
  }, LANDED_MS);
}

export function useLanded(id: string): Landing | null {
  const mountedAt = useRef<number | null>(null);
  mountedAt.current ??= performance.now();
  const born = mountedAt.current;
  const entry = useSyncExternalStore(
    subscribe,
    () => landed.get(id) ?? null,
    () => null,
  );
  if (!entry || (!entry.inPlace && entry.at > born)) return null;
  return entry.how;
}
