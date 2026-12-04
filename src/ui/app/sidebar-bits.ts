"use client";

import { cn } from "@/lib/cn";
import { readStorage, writeStorage } from "@/lib/storage";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/** Pieces of the sidebar shared by its modules (the tree in sidebar.tsx, chat in sidebar-chat.tsx). */

// easel-press, not easel-hover: it eases opacity too, so the row's "…" and "+" fade in.
export const addButtonClass =
  "easel-press flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100";

export const rowClass =
  "easel-sidebar-row easel-hover relative flex min-w-0 items-center rounded-[6px]";

export const navRowClass = (active?: boolean) =>
  cn(
    rowClass,
    "w-full cursor-pointer select-none gap-1.5 px-1 text-left text-[14px] focus-visible:outline-offset-[-2px]",
    active
      ? "bg-[var(--sidebar-active)] font-medium text-[var(--text-primary)]"
      : "text-[var(--sidebar-text)] hover:bg-[var(--sidebar-hover)] data-[state=open]:bg-[var(--sidebar-hover)]",
  );

/** Which sections and rows are open, kept in this browser. */
export const SECTIONS_KEY = "easel-sidebar-sections";

export function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = readStorage(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Open or closed, remembered per key, with the default from Sidebar settings. */
export function useDisclosure(key: string, fallback = true) {
  const [open, setOpenState] = useState(fallback);
  const [animate, setAnimate] = useState(false);
  const openRef = useRef(open);
  openRef.current = open;
  const fallbackRef = useRef(fallback);

  useLayoutEffect(() => {
    const stored = readJson<Record<string, boolean>>(SECTIONS_KEY, {})[key];
    if (typeof stored === "boolean") setOpenState(stored);
  }, [key]);

  // Changing a section's default in Sidebar settings applies to the live section at once.
  useEffect(() => {
    if (fallbackRef.current === fallback) return;
    fallbackRef.current = fallback;
    setAnimate(true);
    setOpenState(fallback);
    const all = readJson<Record<string, boolean>>(SECTIONS_KEY, {});
    delete all[key];
    writeStorage(SECTIONS_KEY, JSON.stringify(all));
  }, [fallback, key]);

  const setOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      const value = typeof next === "function" ? next(openRef.current) : next;
      setAnimate(true);
      setOpenState(value);
      const all = readJson<Record<string, boolean>>(SECTIONS_KEY, {});
      if (all[key] === value) return;
      all[key] = value;
      writeStorage(SECTIONS_KEY, JSON.stringify(all));
    },
    [key],
  );

  return [open, setOpen, animate] as const;
}
