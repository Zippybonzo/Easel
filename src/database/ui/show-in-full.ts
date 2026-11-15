"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * "Show in full" for a database's pages: every property in the page's property list (and the
 * side peek) takes as many lines as its value needs, chips and people wrapping instead of being
 * cut off. A reading preference, so it is per person and per database, kept in this browser.
 * Every property group on screen shares it.
 */
const KEY = "easel:props-in-full";
const EVENT = "easel:props-in-full";

function read(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(KEY);
    const value = raw ? (JSON.parse(raw) as unknown) : null;
    return value && typeof value === "object" ? (value as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function subscribe(onChange: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) onChange();
  };
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useShowInFull(databaseId: string | undefined): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(
    subscribe,
    () => (databaseId ? read()[databaseId] === true : false),
    () => false,
  );
  const set = useCallback(
    (next: boolean) => {
      if (!databaseId) return;
      const all = read();
      if (next) all[databaseId] = true;
      else delete all[databaseId];
      try {
        localStorage.setItem(KEY, JSON.stringify(all));
      } catch {}
      window.dispatchEvent(new Event(EVENT));
    },
    [databaseId],
  );
  return [on, set];
}
