"use client";

import { apiGet } from "@/lib/fetcher";
import type { MailBootstrap } from "@/lib/mail/types";
import { useEffect, useSyncExternalStore } from "react";

/**
 * What the rest of the app knows about Mail without opening it: the Inbox's unread count for
 * the sidebar, and which database is the member's Mail database (so an email's page can show
 * the email). The Mail screen publishes as it goes; elsewhere it is read once, shortly after the
 * shell settles, and again when the window is refocused after a while. Reading never sets
 * Mail up.
 */
let boot: MailBootstrap | null = null;
let loadedAt = 0;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

const emit = () => {
  for (const l of listeners) l();
};

export function publishMailBootstrap(next: MailBootstrap): void {
  loadedAt = Date.now();
  boot = next;
  emit();
}

/** Kept for callers that only know the count. */
export function publishMailUnread(n: number): void {
  if (!boot || boot.folders.inbox.unread === n) return;
  boot = { ...boot, folders: { ...boot.folders, inbox: { ...boot.folders.inbox, unread: n } } };
  emit();
}

function load(): Promise<void> {
  inflight ??= apiGet<MailBootstrap>("/api/mail/bootstrap")
    .then(publishMailBootstrap)
    .catch(() => {
      // Mail may not be available here (a guest); nothing shows.
      loadedAt = Date.now();
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

const STALE_MS = 2 * 60_000;

function useBootValue<T>(pick: (b: MailBootstrap | null) => T, delay: number): T {
  useEffect(() => {
    const first = window.setTimeout(() => {
      if (!loadedAt) void load();
    }, delay);
    const onFocus = () => {
      if (document.visibilityState === "visible" && Date.now() - loadedAt > STALE_MS) void load();
    };
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.clearTimeout(first);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [delay]);
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => pick(boot),
    () => pick(null),
  );
}

export const useMailUnread = (): number => useBootValue((b) => b?.folders.inbox.unread ?? 0, 1500);

/** The member's Mail database id, once known (null until then, or without Mail). */
export const useMailDatabaseId = (): string | null =>
  useBootValue((b) => b?.database?.id ?? null, 0);

export const mailBootstrapSnapshot = (): MailBootstrap | null => boot;
