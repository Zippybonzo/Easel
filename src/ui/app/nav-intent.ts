"use client";

import { useSyncExternalStore } from "react";

export type NavIntent = {
  id: string;
  title: string;
  icon: unknown;
  kind?: "page" | "database" | "base";
};

let current: NavIntent | null = null;
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

export function announceNavigation(intent: NavIntent) {
  current = intent;
  emit();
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
