"use client";

import { apiGet } from "@/lib/fetcher";
import { useEffect, useSyncExternalStore } from "react";

/** A person's own workspace request, as the switcher and /welcome show it. */
export type MyRequest = {
  id: string;
  name: string;
  slug: string;
  guildName: string | null;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  reviewNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
  workspace: { id: string; slug: string; name: string; status: string } | null;
};

/** An unread platform notification (a request, or the answer to one). */
export type PlatformNotice = {
  id: string;
  kind: "workspace_request" | "workspace_approved" | "workspace_declined" | "theme_promo";
  payload_json: string;
  actor_id: string | null;
  created_at: string;
  global_name: string | null;
  username: string | null;
  approved_workspace?: { slug: string; name: string; status: string };
};

export type TenancyStatus = {
  enabled: boolean;
  requests: MyRequest[];
  notifications: PlatformNotice[];
  platformAdmin: boolean;
  pendingReview: number | null;
  unread: number | null;
};

let current: TenancyStatus | null = null;
let inflight: Promise<TenancyStatus | null> | null = null;
let lastFetched = 0;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};

/** Fetches now (or joins a fetch in flight) and tells every subscriber. */
export function refreshTenancyStatus(): Promise<TenancyStatus | null> {
  if (inflight) return inflight;
  inflight = apiGet<TenancyStatus>("/api/onboarding/status")
    .then((next) => {
      current = next;
      lastFetched = Date.now();
      emit();
      return next;
    })
    .catch(() => current)
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Local changes (a withdrawal, a new request) before the next fetch confirms them. */
export function patchTenancyStatus(patch: (status: TenancyStatus) => TenancyStatus) {
  if (!current) return;
  current = patch(current);
  emit();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * The status, kept fresh while the tab is visible: fetched on mount, every `intervalMs`, and
 * whenever the tab comes back, so an approval shows up without a reload.
 */
export function useTenancyStatus(intervalMs = 60_000): TenancyStatus | null {
  const status = useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
  useEffect(() => {
    if (Date.now() - lastFetched > 5_000) void refreshTenancyStatus();
    const tick = () => {
      if (document.visibilityState === "visible") void refreshTenancyStatus();
    };
    const timer = setInterval(tick, intervalMs);
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastFetched > 5_000) tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [intervalMs]);
  return status;
}

export const REQUEST_WORKSPACE_EVENT = "easel:request-workspace";

/** Opens the "Request a workspace" dialog from anywhere (the switcher, Quick Find, /welcome). */
export const openRequestWorkspace = () =>
  window.dispatchEvent(new CustomEvent(REQUEST_WORKSPACE_EVENT));

export const parsePayload = (value: unknown): Record<string, unknown> => {
  if (value && typeof value === "object") return value as Record<string, unknown>;
  try {
    const out = JSON.parse(String(value));
    return out && typeof out === "object" ? out : {};
  } catch {
    return {};
  }
};
