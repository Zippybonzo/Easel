"use client";

import { useSyncExternalStore } from "react";

/**
 * Sidebar shortcuts: one click creates a new row in a database, optionally from a template.
 * They live in this browser (per workspace), like the recent-workspace hint on the login page.
 */
export type Shortcut = {
  id: string;
  label: string;
  databaseId: string;
  templateId: string | null;
};

const EVENT = "easel:shortcuts";
const MAX_SHORTCUTS = 25;
const keyFor = (workspaceId: string) => `easel:shortcuts:${workspaceId}`;
const EMPTY: Shortcut[] = [];
const cache = new Map<string, { raw: string | null; list: Shortcut[] }>();

function read(workspaceId: string): Shortcut[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(keyFor(workspaceId));
  } catch {
    return EMPTY;
  }
  const hit = cache.get(workspaceId);
  if (hit && hit.raw === raw) return hit.list;
  let list = EMPTY;
  try {
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed))
      list = parsed.filter(
        (s): s is Shortcut =>
          !!s &&
          typeof s.id === "string" &&
          typeof s.label === "string" &&
          typeof s.databaseId === "string" &&
          (s.templateId === null || typeof s.templateId === "string"),
      );
  } catch {}
  cache.set(workspaceId, { raw, list });
  return list;
}

function write(workspaceId: string, list: Shortcut[]) {
  try {
    localStorage.setItem(keyFor(workspaceId), JSON.stringify(list.slice(0, MAX_SHORTCUTS)));
  } catch {}
  window.dispatchEvent(new Event(EVENT));
}

const subscribe = (onChange: () => void) => {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
};

export function useShortcuts(workspaceId: string): Shortcut[] {
  return useSyncExternalStore(
    subscribe,
    () => read(workspaceId),
    () => EMPTY,
  );
}

export function hasShortcut(workspaceId: string, databaseId: string, templateId: string | null) {
  return read(workspaceId).some((s) => s.databaseId === databaseId && s.templateId === templateId);
}

export function addShortcut(workspaceId: string, shortcut: Omit<Shortcut, "id">): boolean {
  const list = read(workspaceId);
  if (
    list.some((s) => s.databaseId === shortcut.databaseId && s.templateId === shortcut.templateId)
  )
    return false;
  write(workspaceId, [...list, { ...shortcut, id: crypto.randomUUID() }]);
  return true;
}

export function removeShortcut(workspaceId: string, id: string) {
  write(
    workspaceId,
    read(workspaceId).filter((s) => s.id !== id),
  );
}
