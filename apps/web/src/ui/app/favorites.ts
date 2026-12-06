import { useSyncExternalStore } from "react";

let ids: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The sidebar publishes its favourites here so any menu can say Add or Remove. */
export function setFavoriteIds(next: Iterable<string>) {
  const incoming = new Set(next);
  if (incoming.size === ids.size && [...incoming].every((id) => ids.has(id))) return;
  ids = incoming;
  for (const listener of listeners) listener();
}

export function useIsFavorite(id: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => ids.has(id),
    () => false,
  );
}

export function isFavoriteId(id: string): boolean {
  return ids.has(id);
}

/**
 * A star was just clicked: the sidebar's Favourites follow at once (and go back if the server
 * says no), instead of waiting for the request and the sidebar's reload after it.
 */
export const FAVORITE_EVENT = "easel:favorite-toggled";

export type FavoriteToggle = {
  page: { id: string; title?: string | null; icon?: unknown; kind?: "page" | "database" | "base" };
  favorite: boolean;
};

export function announceFavorite(page: FavoriteToggle["page"], favorite: boolean) {
  window.dispatchEvent(
    new CustomEvent<FavoriteToggle>(FAVORITE_EVENT, { detail: { page, favorite } }),
  );
}
