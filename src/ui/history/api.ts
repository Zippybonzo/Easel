"use client";

import { apiGet, apiPost } from "@/lib/fetcher";
import type { VersionDetail, VersionSummary } from "@/server/db/queries/versions";
import { useCallback, useEffect, useSyncExternalStore } from "react";

export type { VersionDetail, VersionSummary };

export const CURRENT = "current";

type ListState = {
  versions: VersionSummary[];
  nextCursor: string | null;
  status: "loading" | "ready" | "error";
  loadingMore: boolean;
  loadedAt: number;
};

const EMPTY: ListState = {
  versions: [],
  nextCursor: null,
  status: "loading",
  loadingMore: false,
  loadedAt: 0,
};

const lists = new Map<string, ListState>();
const listeners = new Map<string, Set<() => void>>();
const inflight = new Map<string, Promise<void>>();

function setList(pageId: string, patch: Partial<ListState>) {
  lists.set(pageId, { ...(lists.get(pageId) ?? EMPTY), ...patch });
  for (const listener of listeners.get(pageId) ?? []) listener();
}

const listUrl = (pageId: string, cursor?: string | null) =>
  `/api/pages/${pageId}/versions?limit=40${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;

export function reloadVersions(pageId: string): Promise<void> {
  const running = inflight.get(pageId);
  if (running) return running;
  if (!lists.get(pageId)?.versions.length) setList(pageId, { status: "loading" });
  const task = apiGet<{ versions: VersionSummary[]; nextCursor: string | null }>(listUrl(pageId))
    .then((r) =>
      setList(pageId, {
        versions: r.versions,
        nextCursor: r.nextCursor,
        status: "ready",
        loadedAt: Date.now(),
      }),
    )
    .catch(() => setList(pageId, { status: "error" }))
    .finally(() => inflight.delete(pageId));
  inflight.set(pageId, task);
  return task;
}

export async function loadMoreVersions(pageId: string): Promise<void> {
  const state = lists.get(pageId);
  if (!state?.nextCursor || state.loadingMore) return;
  setList(pageId, { loadingMore: true });
  try {
    const r = await apiGet<{ versions: VersionSummary[]; nextCursor: string | null }>(
      listUrl(pageId, state.nextCursor),
    );
    const seen = new Set(state.versions.map((v) => v.id));
    setList(pageId, {
      versions: [...state.versions, ...r.versions.filter((v) => !seen.has(v.id))],
      nextCursor: r.nextCursor,
      loadingMore: false,
    });
  } catch {
    setList(pageId, { loadingMore: false });
    throw new Error("Could not load more versions");
  }
}

/** Shared between the side panel and the history modal, so both show the same list. */
export function useVersionList(pageId: string, maxAgeMs = 5_000) {
  const subscribe = useCallback(
    (listener: () => void) => {
      const set = listeners.get(pageId) ?? new Set();
      set.add(listener);
      listeners.set(pageId, set);
      return () => set.delete(listener);
    },
    [pageId],
  );
  const state = useSyncExternalStore(
    subscribe,
    () => lists.get(pageId) ?? EMPTY,
    () => EMPTY,
  );
  useEffect(() => {
    const current = lists.get(pageId);
    if (!current || current.status === "error" || Date.now() - current.loadedAt > maxAgeMs)
      void reloadVersions(pageId);
  }, [pageId, maxAgeMs]);
  return state;
}

const details = new Map<string, Promise<VersionDetail>>();

export function loadVersion(pageId: string, versionId: string): Promise<VersionDetail> {
  const key = `${pageId}:${versionId}`;
  const cached = versionId === CURRENT ? undefined : details.get(key);
  if (cached) return cached;
  const task = apiGet<{ version: VersionDetail }>(
    `/api/pages/${pageId}/versions/${encodeURIComponent(versionId)}`,
  ).then((r) => r.version);
  if (versionId !== CURRENT) {
    details.set(key, task);
    task.catch(() => details.delete(key));
  }
  return task;
}

export function peekVersion(pageId: string, versionId: string): boolean {
  return details.has(`${pageId}:${versionId}`);
}

export async function saveVersionNow(pageId: string): Promise<{ id: string; created: boolean }> {
  const result = await apiPost<{ id: string; created: boolean }>(`/api/pages/${pageId}/versions`);
  await reloadVersions(pageId);
  return result;
}

export async function restoreVersionById(
  pageId: string,
  versionId: string,
): Promise<{ previousVersionId: string }> {
  const result = await apiPost<{ ok: true; previousVersionId: string }>(
    `/api/pages/${pageId}/versions/${encodeURIComponent(versionId)}/restore`,
  );
  void reloadVersions(pageId);
  return result;
}

export function setVersionParam(versionId: string | null) {
  const url = new URL(window.location.href);
  if (versionId) url.searchParams.set("version", versionId);
  else url.searchParams.delete("version");
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}
