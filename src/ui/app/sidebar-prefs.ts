"use client";

import { apiPatch } from "@/lib/fetcher";
import {
  type SidebarPrefs,
  defaultSidebarPrefs,
  mergeSidebarPrefs,
  newerPrefs,
  normalizeSidebarPrefs,
} from "@/lib/sidebar-prefs";
import { readStorage, writeStorage } from "@/lib/storage";
import { useCallback, useEffect, useSyncExternalStore } from "react";

const CACHE_KEY = "easel-sidebar-prefs";
const SAVE_DELAY = 400;

let current: SidebarPrefs | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

function readCache(): SidebarPrefs | null {
  try {
    const raw = readStorage(CACHE_KEY);
    return raw ? normalizeSidebarPrefs(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function snapshot(): SidebarPrefs {
  if (!current) current = readCache() ?? defaultSidebarPrefs();
  return current;
}

/**
 * Seeds the store from the server copy carried by the sidebar tree. Called during render so the
 * very first client render matches the server-rendered sidebar; a newer local copy (a change
 * made moments ago whose save has not landed) wins.
 */
export function seedSidebarPrefs(server: SidebarPrefs | undefined) {
  if (typeof window === "undefined" || !server) return;
  const local = current ?? readCache();
  const next = local ? newerPrefs(server, local) : server;
  if (next === current) return;
  current = next;
  if (next === server) writeStorage(CACHE_KEY, JSON.stringify(server));
}

function save(prefs: SidebarPrefs) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void apiPatch("/api/me/prefs", { sidebar: prefs }).catch(() => {});
  }, SAVE_DELAY);
}

export function updateSidebarPrefs(
  patch: Partial<SidebarPrefs> | ((prev: SidebarPrefs) => Partial<SidebarPrefs>),
) {
  const prev = snapshot();
  const next = mergeSidebarPrefs(prev, {
    ...(typeof patch === "function" ? patch(prev) : patch),
    updatedAt: Date.now(),
  });
  current = next;
  writeStorage(CACHE_KEY, JSON.stringify(next));
  emit();
  save(next);
}

let watching = false;
const SERVER_DEFAULT = defaultSidebarPrefs();

function onStorage(event: StorageEvent) {
  if (event.key !== CACHE_KEY || !event.newValue) return;
  try {
    current = normalizeSidebarPrefs(JSON.parse(event.newValue));
    emit();
  } catch {}
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!watching) {
    watching = true;
    window.addEventListener("storage", onStorage);
  }
  return () => {
    listeners.delete(listener);
  };
}

/** The signed-in user's sidebar layout and behaviour; `initial` is the server copy for SSR. */
export function useSidebarPrefs(initial?: SidebarPrefs) {
  if (initial && typeof window !== "undefined") seedSidebarPrefs(initial);
  const prefs = useSyncExternalStore(subscribe, snapshot, () => initial ?? SERVER_DEFAULT);
  useEffect(() => {
    if (initial) {
      seedSidebarPrefs(initial);
      if (current !== prefs) emit();
    }
  }, [initial]);
  const update = useCallback(updateSidebarPrefs, []);
  return [prefs, update] as const;
}
