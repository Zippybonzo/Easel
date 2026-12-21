"use client";

import { prefetchComments } from "@/editor/comments-prefetch";
import { useSyncExternalStore } from "react";
import { inDesktopSidebar, warmPageBody } from "./warm";

export type NavIntent = {
  id: string;
  title: string;
  icon: unknown;
  kind?: "page" | "database" | "base";
  /**
   * The page's cover as the link knows it: null for none, undefined when it doesn't know. The
   * pending page draws the cover's space from it, so the title doesn't drop when the page lands.
   */
  cover?: unknown;
  /**
   * A page being made. It is empty, so its pending page draws no body and its title is ready to
   * type into before the page itself arrives (see `announceNewPage`).
   */
  fresh?: boolean;
};

let current: NavIntent | null = null;
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

/** Covers seen in lists that know them (Home's cards), for links that don't (the sidebar). */
const knownCovers = new Map<string, unknown>();
const KNOWN_COVERS_LIMIT = 200;

export function shareCover(id: string, cover: unknown) {
  if (cover === undefined) return;
  knownCovers.delete(id);
  knownCovers.set(id, cover);
  if (knownCovers.size > KNOWN_COVERS_LIMIT)
    knownCovers.delete(knownCovers.keys().next().value as string);
}

/** What has been typed into a new page's title while the page was still on its way. */
let freshTitle: { id: string; text: string; caret: number } | null = null;

export function announceNavigation(intent: NavIntent) {
  if (intent.cover !== undefined) shareCover(intent.id, intent.cover);
  // The made page takes over from its stand-in, along with anything typed into its title.
  if (freshTitle && freshTitle.id !== intent.id)
    freshTitle =
      intent.fresh && current?.fresh && current.id === freshTitle.id
        ? { ...freshTitle, id: intent.id }
        : null;
  current =
    intent.cover === undefined && knownCovers.has(intent.id)
      ? { ...intent, cover: knownCovers.get(intent.id) }
      : intent;
  emit();
  // In Desktop's sidebar the page opens in a tab, which does all this for itself (see
  // announceFromSidebar). Here it would open a second live connection to the page's document.
  if (inDesktopSidebar()) return;
  // The page's body code starts loading with the navigation, beside its server render, and so
  // do its comments, which its editor waits on (a page being made has none).
  warmPageBody(intent.kind);
  if (!intent.fresh && intent.kind !== "base") prefetchComments(intent.id);
  // Its live connection too: the stored copy starts loading and the sync starts now, beside the
  // page's own request, rather than once the editor has mounted.
  if (!intent.fresh && (intent.kind === "page" || intent.kind === undefined))
    void import("@/editor/collab/pool").then((m) => m.prewarmProvider(intent.id)).catch(() => {});
}

export function clearNavigation(id?: string) {
  if (!current || (id && current.id !== id)) return;
  current = null;
  emit();
}

let provisional = 0;

/**
 * "New page" answers at once: an empty page, its title taking keys, stands in while the server
 * makes the real one. Call the result with the new page's id when it exists (then announce and
 * open it as usual, with `fresh: true`), or with null if making it failed.
 */
export function announceNewPage(): (made: string | null) => void {
  const id = `new:${++provisional}`;
  catchEarlyKeys(id);
  announceNavigation({ id, title: "", icon: null, kind: "page", cover: null, fresh: true });
  return (made) => {
    if (made) return;
    stopEarlyKeys();
    if (freshTitle?.id === id) freshTitle = null;
    clearNavigation(id);
  };
}

let stopEarly: (() => void) | null = null;
const EARLY_KEYS_MS = 2000;

/**
 * Keys typed in the instant between "New page" and its title taking focus (a busy main thread
 * can hold that up), or between the stand-in's title going and the page's own taking over, are
 * kept for the title instead of falling on whatever had focus.
 */
export function catchEarlyKeys(id: string) {
  stopEarlyKeys();
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    // Never from a field: the title (stand-in or real) or anything else being typed into.
    const target = e.target as HTMLElement | null;
    if (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? ""))
      return;
    // The stand-in's id, or the made page's once it has taken over.
    const page = current?.fresh ? current.id : id;
    const text = readFreshTitle(page)?.text ?? "";
    if (e.key.length === 1) writeFreshTitle(page, text + e.key, text.length + 1);
    else if (e.key === "Backspace")
      writeFreshTitle(page, text.slice(0, -1), Math.max(0, text.length - 1));
    else return;
    e.preventDefault();
  };
  window.addEventListener("keydown", onKey, true);
  const timer = setTimeout(stopEarlyKeys, EARLY_KEYS_MS);
  stopEarly = () => {
    clearTimeout(timer);
    window.removeEventListener("keydown", onKey, true);
  };
}

/** The new page's title has focus (PendingPage's stand-in): keys go to it from here on. */
export function stopEarlyKeys() {
  stopEarly?.();
  stopEarly = null;
}

export function writeFreshTitle(id: string, text: string, caret: number) {
  freshTitle = { id, text, caret };
}

export function readFreshTitle(id: string): { text: string; caret: number } | null {
  return freshTitle?.id === id ? freshTitle : null;
}

/**
 * The arriving page claims what was typed into its stand-in's title (once). Clearing the
 * navigation leaves it: the page's chrome can arrive a moment before the page itself does.
 */
export function takeFreshTitle(id: string): { text: string; caret: number } | null {
  const taken = readFreshTitle(id);
  if (taken) freshTitle = null;
  return taken;
}

export function peekNavigation(): NavIntent | null {
  return current;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export { subscribe as subscribeNavigation };

export function useNavIntent(): NavIntent | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}
