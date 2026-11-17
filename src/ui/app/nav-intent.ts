"use client";

import { useSyncExternalStore } from "react";
import { warmPageBody } from "./warm";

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

export function announceNavigation(intent: NavIntent) {
  if (intent.cover !== undefined) shareCover(intent.id, intent.cover);
  current =
    intent.cover === undefined && knownCovers.has(intent.id)
      ? { ...intent, cover: knownCovers.get(intent.id) }
      : intent;
  emit();
  // The page's body code starts loading with the navigation, beside its server render.
  warmPageBody(intent.kind);
}

export function clearNavigation(id?: string) {
  if (!current || (id && current.id !== id)) return;
  current = null;
  emit();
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
