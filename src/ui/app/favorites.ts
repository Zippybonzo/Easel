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
