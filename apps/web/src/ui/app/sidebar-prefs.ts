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

/**
 * Layouts and tabs belong to one person in one workspace, so every copy here (this tab's, this
 * browser's cache, the server's) is keyed by workspace. `activeId` is the workspace the sidebar on
 * screen belongs to; the hook sets it, and the exported helpers act on it.
 */
const CACHE_KEY = "easel-sidebar-prefs";
const SAVE_DELAY = 400;

const store = new Map<string, SidebarPrefs>();
let activeId: string | null = null;
const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();

const cacheKey = (workspaceId: string) => `${CACHE_KEY}:${workspaceId}`;

const emit = () => {
  for (const listener of listeners) listener();
};

function readCache(workspaceId: string): SidebarPrefs | null {
  try {
    const raw = readStorage(cacheKey(workspaceId));
    return raw ? normalizeSidebarPrefs(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

const SERVER_DEFAULT = defaultSidebarPrefs();

function snapshot(): SidebarPrefs {
  if (!activeId) return SERVER_DEFAULT;
  let prefs = store.get(activeId);
  if (!prefs) {
    prefs = readCache(activeId) ?? defaultSidebarPrefs();
    store.set(activeId, prefs);
  }
  return prefs;
}

/**
 * Seeds one workspace's copy from the server's, carried by the sidebar tree. Called during render
 * so the very first client render matches the server-rendered sidebar; a newer local copy (a
 * change made moments ago whose save has not landed) wins.
 */
export function seedSidebarPrefs(workspaceId: string, server: SidebarPrefs | undefined) {
  if (typeof window === "undefined" || !server) return;
  const local = store.get(workspaceId) ?? readCache(workspaceId);
  const next = local ? newerPrefs(server, local) : server;
  if (next === store.get(workspaceId)) return;
  store.set(workspaceId, next);
  if (next === server) writeStorage(cacheKey(workspaceId), JSON.stringify(server));
}

function save(workspaceId: string, prefs: SidebarPrefs) {
  const pending = saveTimers.get(workspaceId);
  if (pending) clearTimeout(pending);
  saveTimers.set(
    workspaceId,
    setTimeout(() => {
      saveTimers.delete(workspaceId);
      void apiPatch("/api/me/prefs", { sidebar: prefs, workspaceId }).catch(() => {});
    }, SAVE_DELAY),
  );
}

export function updateSidebarPrefs(
  patch: Partial<SidebarPrefs> | ((prev: SidebarPrefs) => Partial<SidebarPrefs>),
) {
  const id = activeId;
  if (!id) return;
  const prev = snapshot();
  const next = mergeSidebarPrefs(prev, {
    ...(typeof patch === "function" ? patch(prev) : patch),
    updatedAt: Date.now(),
  });
  store.set(id, next);
  writeStorage(cacheKey(id), JSON.stringify(next));
  emit();
  save(id, next);
}

let watching = false;

function onStorage(event: StorageEvent) {
  if (!event.key?.startsWith(`${CACHE_KEY}:`) || !event.newValue) return;
  try {
    store.set(
      event.key.slice(CACHE_KEY.length + 1),
      normalizeSidebarPrefs(JSON.parse(event.newValue)),
    );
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

/**
 * The signed-in user's sidebar layout and behaviour in one workspace; `initial` is the server
 * copy for SSR. Passing `workspaceId` makes it the workspace the helpers above act on.
 */
export function useSidebarPrefs(initial?: SidebarPrefs, workspaceId?: string) {
  if (workspaceId) {
    activeId = workspaceId;
    if (initial && typeof window !== "undefined") seedSidebarPrefs(workspaceId, initial);
  }
  const prefs = useSyncExternalStore(subscribe, snapshot, () => initial ?? SERVER_DEFAULT);
  useEffect(() => {
    if (initial && workspaceId) {
      seedSidebarPrefs(workspaceId, initial);
      if (store.get(workspaceId) !== prefs) emit();
    }
  }, [initial, workspaceId]);
  const update = useCallback(updateSidebarPrefs, []);
  return [prefs, update] as const;
}
