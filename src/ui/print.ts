"use client";

import { useSyncExternalStore } from "react";

let printing = false;
let restoreTheme: string | null = null;
const listeners = new Set<() => void>();

const setPrinting = (next: boolean) => {
  if (printing === next) return;
  printing = next;
  const root = document.documentElement;
  if (next) {
    root.dataset.printing = "true";
    if (root.dataset.theme === "dark" || root.dataset.theme === "amoled") {
      restoreTheme = root.dataset.theme;
      root.dataset.theme = "light";
    }
  } else {
    delete root.dataset.printing;
    if (restoreTheme) root.dataset.theme = restoreTheme;
    restoreTheme = null;
  }
  for (const listener of listeners) listener();
};

if (typeof window !== "undefined") {
  window.addEventListener("beforeprint", () => setPrinting(true));
  window.addEventListener("afterprint", () => setPrinting(false));
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const usePrinting = () =>
  useSyncExternalStore(
    subscribe,
    () => printing,
    () => false,
  );

export function printPage() {
  setTimeout(() => window.print(), 150);
}
