"use client";

import { ApiError, apiGet, apiPost, apiPut } from "@/lib/fetcher";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { BlockDraft, SuggestionDTO, SuggestionsPayload } from "./types";

/**
 * Suggested edits on the client (docs/suggestions.md): which mode each page is in, and the
 * open suggestions on each page, shared by everything on screen that shows them (the editor,
 * the topbar switch, a database's cells, the review panel). One fetch per page, refetched
 * whenever someone on the page says they changed.
 */

export type EditMode = "editing" | "suggesting" | "viewing";

type Entry = {
  payload: SuggestionsPayload | null;
  loading: boolean;
  /** Bumped on every change, for effects that follow it. */
  version: number;
};

const entries = new Map<string, Entry>();
const modes = new Map<string, EditMode>();
const listeners = new Set<() => void>();
const inflight = new Map<string, Promise<void>>();
const EMPTY: Entry = { payload: null, loading: false, version: 0 };

const notify = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const MODE_KEY = (pageId: string) => `easel:edit-mode:${pageId}`;

function storedMode(pageId: string): EditMode | null {
  try {
    const raw = localStorage.getItem(MODE_KEY(pageId));
    return raw === "editing" || raw === "suggesting" || raw === "viewing" ? raw : null;
  } catch {
    return null;
  }
}

/**
 * The mode a page opens in: what this person picked there last, else Suggesting for someone
 * who can only suggest and Editing for someone who can edit. A mode they can't use falls back.
 */
export function effectiveMode(pageId: string, can: { edit: boolean; suggest: boolean }): EditMode {
  const picked = modes.get(pageId) ?? storedMode(pageId);
  if (picked === "editing" && can.edit) return "editing";
  if (picked === "suggesting" && can.suggest) return "suggesting";
  if (picked === "viewing") return "viewing";
  return can.edit ? "editing" : can.suggest ? "suggesting" : "viewing";
}

export function setEditMode(pageId: string, mode: EditMode): void {
  modes.set(pageId, mode);
  try {
    localStorage.setItem(MODE_KEY(pageId), mode);
  } catch {}
  notify();
  window.dispatchEvent(new CustomEvent("easel:edit-mode", { detail: { pageId, mode } }));
}

export function useEditMode(pageId: string | null, can: { edit: boolean; suggest: boolean }) {
  const mode = useSyncExternalStore(
    subscribe,
    () => (pageId ? effectiveMode(pageId, can) : "viewing"),
    () => (can.edit ? "editing" : "viewing"),
  );
  const set = useCallback((next: EditMode) => pageId && setEditMode(pageId, next), [pageId]);
  return [mode, set] as const;
}

export async function loadSuggestions(pageId: string): Promise<void> {
  const running = inflight.get(pageId);
  if (running) return running;
  const entry = entries.get(pageId) ?? EMPTY;
  entries.set(pageId, { ...entry, loading: true });
  const job = apiGet<SuggestionsPayload>(`/api/pages/${pageId}/suggestions`)
    .then((payload) => {
      entries.set(pageId, { payload, loading: false, version: entry.version + 1 });
    })
    .catch(() => {
      entries.set(pageId, { ...(entries.get(pageId) ?? EMPTY), loading: false });
    })
    .finally(() => {
      inflight.delete(pageId);
      notify();
    });
  inflight.set(pageId, job);
  return job;
}

/** Applies a change locally before the server confirms it (accepting, rejecting, suggesting). */
function patchLocal(pageId: string, fn: (list: SuggestionDTO[]) => SuggestionDTO[]): void {
  const entry = entries.get(pageId);
  if (!entry?.payload) return;
  entries.set(pageId, {
    ...entry,
    payload: { ...entry.payload, suggestions: fn(entry.payload.suggestions) },
    version: entry.version + 1,
  });
  notify();
}

/** Everyone else with the page open refetches; set from the page's socket or a room. */
export function suggestionsChanged(pageId: string): void {
  void loadSuggestions(pageId);
}

export function useSuggestionsOf(pageId: string | null): Entry {
  useEffect(() => {
    if (!pageId) return;
    if (!entries.get(pageId)?.payload) void loadSuggestions(pageId);
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ pageId?: string }>).detail;
      if (!detail?.pageId || detail.pageId === pageId) void loadSuggestions(pageId);
    };
    window.addEventListener("easel:suggestions-changed", onChanged);
    return () => window.removeEventListener("easel:suggestions-changed", onChanged);
  }, [pageId]);
  return useSyncExternalStore(
    subscribe,
    () => (pageId ? (entries.get(pageId) ?? EMPTY) : EMPTY),
    () => EMPTY,
  );
}

export function announceSuggestions(pageId: string): void {
  window.dispatchEvent(new CustomEvent("easel:suggestions-changed", { detail: { pageId } }));
}

export async function saveBlockDrafts(pageId: string, drafts: BlockDraft[]): Promise<void> {
  await apiPut(`/api/pages/${pageId}/suggestions/blocks`, { drafts });
  await loadSuggestions(pageId);
}

export async function suggestChange(
  pageId: string,
  input: {
    op: "update" | "create" | "delete";
    targetId?: string | null;
    tableId?: string | null;
    fieldId?: string | null;
    key?: string;
    before?: unknown;
    after?: unknown;
  },
): Promise<string | null> {
  const res = await apiPost<{ id: string | null }>(`/api/pages/${pageId}/suggestions`, input);
  await loadSuggestions(pageId);
  return res.id;
}

export type ResolveOutcome = { ok: true } | { ok: false; message: string };

export async function resolveSuggestionOn(
  pageId: string,
  id: string,
  action: "accept" | "reject",
): Promise<ResolveOutcome> {
  let removed: SuggestionDTO | undefined;
  patchLocal(pageId, (list) => {
    removed = list.find((s) => s.id === id);
    return list.filter((s) => s.id !== id);
  });
  try {
    await apiPost(`/api/suggestions/${id}`, { action });
    return { ok: true };
  } catch (e) {
    if (removed) patchLocal(pageId, (list) => [...list, removed!]);
    return {
      ok: false,
      message: e instanceof ApiError ? e.message : "That suggestion couldn’t be updated",
    };
  } finally {
    void loadSuggestions(pageId);
  }
}

/** "Kit", "Kit and Ada", "Kit and 3 others". */
export function authorsLabel(list: SuggestionDTO[]): string {
  const names = [...new Set(list.map((s) => s.author.name))];
  if (names.length <= 1) return names[0] ?? "Someone";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]} and ${names.length - 1} others`;
}
