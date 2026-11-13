"use client";

import { ApiError, api } from "@/lib/fetcher";
import {
  type OnboardingPrefs,
  type OnboardingStep,
  isOnboardingActive,
  markStep,
  mergeOnboarding,
  normalizeOnboarding,
  sameClientFields,
} from "@/lib/onboarding";
import { readStorage, writeStorage } from "@/lib/storage";
import { useEffect, useSyncExternalStore } from "react";

/**
 * The signed-in person's onboarding progress. Seeded from the server copy that rides along with
 * the sidebar tree (so the first paint is right), cached in localStorage so a step done in one
 * tab shows in the others at once, and saved to `PATCH /api/me/prefs` after a short pause.
 */

const CACHE_PREFIX = "easel-onboarding:";
const SAVE_DELAY = 400;
const RETRY_DELAY = 5000;

let owner: string | null = null;
let current: OnboardingPrefs | null = null;
let active = false;
let dirty = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

const cacheKey = () => `${CACHE_PREFIX}${owner}`;

function readCache(): OnboardingPrefs | null {
  try {
    const raw = readStorage(cacheKey());
    return raw ? normalizeOnboarding(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function adopt(next: OnboardingPrefs) {
  current = next;
  active = isOnboardingActive(next);
}

function flush(keepalive = false) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  if (!dirty || !current) return;
  dirty = false;
  const { steps, dismissedAt, completedAt, updatedAt } = current;
  void api("/api/me/prefs", {
    method: "PATCH",
    json: {
      onboarding: {
        steps,
        dismissedAt: dismissedAt ?? null,
        completedAt: completedAt ?? null,
        updatedAt,
      },
    },
    keepalive,
  }).catch((error) => {
    // Offline or a server error: try again shortly. A rejected body would only fail again.
    if (error instanceof ApiError && error.status < 500) return;
    dirty = true;
    if (!saveTimer) saveTimer = setTimeout(flush, RETRY_DELAY);
  });
}

function scheduleSave() {
  dirty = true;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, SAVE_DELAY);
}

function commit(next: OnboardingPrefs) {
  adopt(next);
  writeStorage(cacheKey(), JSON.stringify(next));
  emit();
  scheduleSave();
}

/**
 * Seeds the store from the server copy. Runs during render, like the sidebar preferences, so
 * the first client render matches the server's; a newer local copy (a change whose save has
 * not landed yet) wins and is saved again.
 */
export function seedOnboarding(userId: string, server: OnboardingPrefs | undefined) {
  if (typeof window === "undefined" || !server) return;
  if (owner !== userId) {
    owner = userId;
    current = null;
  }
  const local = current ?? readCache();
  const next = local ? mergeOnboarding(server, local) : server;
  if (current && JSON.stringify(current) === JSON.stringify(next)) return;
  adopt(next);
  writeStorage(cacheKey(), JSON.stringify(next));
  if (!sameClientFields(server, next)) dirty = true;
}

/**
 * Notes that the person did one of the onboarding steps. Safe to call from anywhere, without
 * React: it is a single in-memory check unless onboarding is under way and the step is new.
 */
export function markOnboardingStep(step: OnboardingStep) {
  if (!active || !current || current.steps[step]) return;
  const now = Date.now();
  commit(markStep(current, step, new Date(now).toISOString(), now));
}

export function hideOnboarding() {
  if (!current || current.dismissedAt) return;
  const now = Date.now();
  commit({ ...current, dismissedAt: new Date(now).toISOString(), updatedAt: now });
}

export function showOnboarding() {
  if (!current?.dismissedAt) return;
  const { dismissedAt: _, ...rest } = current;
  commit({ ...rest, updatedAt: Date.now() });
}

const snapshot = () => current;

let watching = false;

function onStorage(event: StorageEvent) {
  if (!owner || event.key !== cacheKey() || !event.newValue) return;
  try {
    const incoming = normalizeOnboarding(JSON.parse(event.newValue));
    const merged = current ? mergeOnboarding(incoming, current) : incoming;
    // Each tab keeps the starter page of the workspace it is showing.
    adopt({ ...merged, starter: current?.starter ?? incoming.starter });
    emit();
  } catch {}
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!watching) {
    watching = true;
    window.addEventListener("storage", onStorage);
    window.addEventListener("pagehide", () => flush(true));
  }
  return () => {
    listeners.delete(listener);
  };
}

/** The person's onboarding state; `initial` is the server copy, used for SSR and to seed. */
export function useOnboarding(userId: string, initial?: OnboardingPrefs): OnboardingPrefs | null {
  if (initial && typeof window !== "undefined") seedOnboarding(userId, initial);
  const prefs = useSyncExternalStore(subscribe, snapshot, () => initial ?? null);
  useEffect(() => {
    if (!initial) return;
    seedOnboarding(userId, initial);
    if (current !== prefs) emit();
    if (dirty && !saveTimer) scheduleSave();
  }, [initial, userId]);
  return prefs;
}
