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

/** False when the shortcut already exists or the list is full (nothing is written then). */
export function addShortcut(workspaceId: string, shortcut: Omit<Shortcut, "id">): boolean {
  const list = read(workspaceId);
  if (list.length >= MAX_SHORTCUTS) return false;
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

const IRREGULAR: Record<string, string> = {
  people: "person",
  children: "child",
  men: "man",
  women: "woman",
  mice: "mouse",
  geese: "goose",
  teeth: "tooth",
  feet: "foot",
  data: "data",
  news: "news",
  series: "series",
  species: "species",
};

function singularWord(word: string): string {
  const lower = word.toLowerCase();
  if (IRREGULAR[lower]) return IRREGULAR[lower];
  if (lower.length <= 3 || /(ss|us|is)$/.test(lower)) return lower;
  if (/ies$/.test(lower)) return `${lower.slice(0, -3)}y`;
  if (/(ches|shes|xes|zes|sses)$/.test(lower)) return lower.slice(0, -2);
  if (/s$/.test(lower)) return lower.slice(0, -1);
  return lower;
}

/**
 * "Tasks" → "task", "Reading List" → "reading list", "Bug Trackers" → "bug tracker": the label a
 * "New …" shortcut uses for one row of a database. Only the last word is made singular.
 */
export function singularLabel(title: string): string {
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "page";
  const last = singularWord(words.pop()!);
  return [...words.map((w) => (/^[A-Z0-9]{2,}$/.test(w) ? w : w.toLowerCase())), last].join(" ");
}
