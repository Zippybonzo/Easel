"use client";

import { apiGet } from "@/lib/fetcher";
import type { MailBootstrap } from "@/lib/mail/types";
import { useEffect, useSyncExternalStore } from "react";

/**
 * The Inbox's unread count for the sidebar's Mail row. The Mail screen publishes it as it goes;
 * elsewhere it is read once, shortly after the shell settles (never in the way of first paint),
 * and again when the window is refocused after a while.
 */
let count = 0;
let loadedAt = 0;
let inflight = false;
const listeners = new Set<() => void>();

export function publishMailUnread(n: number): void {
  loadedAt = Date.now();
  if (n === count) return;
  count = n;
  for (const l of listeners) l();
}

async function load(): Promise<void> {
  if (inflight) return;
  inflight = true;
  try {
    const boot = await apiGet<MailBootstrap>("/api/mail/bootstrap");
    publishMailUnread(boot.folders?.inbox?.unread ?? 0);
  } catch {
    // Mail may not be set up for this workspace; the row just shows no badge.
  } finally {
    inflight = false;
  }
}

const STALE_MS = 2 * 60_000;

export function useMailUnread(): number {
  useEffect(() => {
    const first = window.setTimeout(() => {
      if (!loadedAt) void load();
    }, 1500);
    const onFocus = () => {
      if (document.visibilityState === "visible" && Date.now() - loadedAt > STALE_MS) void load();
    };
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.clearTimeout(first);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, []);
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => count,
    () => 0,
  );
}
