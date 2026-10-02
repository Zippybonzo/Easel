"use client";

import { apiPost } from "@/lib/fetcher";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ChartData } from "../chart/chart-canvas";
import { MAX_WIDGET_BATCH, type WidgetQuery, widgetQueryKey } from "./config";

export type NumberMeasure = { value: unknown; rows: number };
export type NumberData = NumberMeasure & { base: NumberMeasure | null };

export type WidgetData =
  | { kind: "chart"; chart: ChartData & { categoryColors: string[] } }
  | { kind: "number"; number: NumberData };

type BatchResult = { ok: true; data: WidgetData } | { ok: false; status: number; error: string };

export type WidgetEntry = {
  data: WidgetData | null;
  error: string | null;
  denied: boolean;
  loading: boolean;
  /** When the data was last fetched. */
  at: number;
  stale: boolean;
};

type Pending = { key: string; containerId: string; sourceId: string; query: WidgetQuery };

const BATCH_WINDOW_MS = 24;
const QUERY_DEBOUNCE_MS = 320;
const CACHE_LIMIT = 200;

const entries = new Map<string, WidgetEntry & { sourceId: string; containerId: string }>();
const listeners = new Map<string, Set<() => void>>();
let queue: Pending[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

const notify = (key: string) => {
  for (const listener of listeners.get(key) ?? []) listener();
};

function write(
  key: string,
  next: Partial<WidgetEntry>,
  meta?: { sourceId: string; containerId: string },
) {
  const previous = entries.get(key);
  const base = previous ?? {
    data: null,
    error: null,
    denied: false,
    loading: false,
    at: 0,
    stale: true,
    sourceId: meta?.sourceId ?? "",
    containerId: meta?.containerId ?? "",
  };
  entries.delete(key);
  entries.set(key, { ...base, ...next });
  if (entries.size > CACHE_LIMIT) {
    for (const [oldest] of entries) {
      if (listeners.get(oldest)?.size) continue;
      entries.delete(oldest);
      if (entries.size <= CACHE_LIMIT) break;
    }
  }
  notify(key);
}

async function flush() {
  timer = null;
  const batch = queue;
  queue = [];
  const byContainer = new Map<string, Pending[]>();
  for (const item of batch)
    byContainer.set(item.containerId, [...(byContainer.get(item.containerId) ?? []), item]);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  await Promise.all(
    [...byContainer].flatMap(([containerId, items]) => {
      const chunks: Pending[][] = [];
      for (let i = 0; i < items.length; i += MAX_WIDGET_BATCH)
        chunks.push(items.slice(i, i + MAX_WIDGET_BATCH));
      return chunks.map(async (chunk) => {
        try {
          const res = await apiPost<{ results: BatchResult[] }>(
            `/api/databases/${containerId}/widgets`,
            { queries: chunk.map((c) => c.query), timezone },
          );
          chunk.forEach((item, i) => {
            const result = res.results[i];
            if (result?.ok)
              write(item.key, {
                data: result.data,
                error: null,
                denied: false,
                loading: false,
                at: Date.now(),
                stale: false,
              });
            else
              write(item.key, {
                error: result?.error ?? "This widget could not be loaded",
                denied: result?.status === 404 || result?.status === 403,
                loading: false,
                at: Date.now(),
                stale: false,
              });
          });
        } catch (e) {
          const status = (e as { status?: number }).status ?? 0;
          for (const item of chunk)
            write(item.key, {
              error: (e as Error).message || "This widget could not be loaded",
              denied: [401, 403, 404].includes(status),
              loading: false,
              at: Date.now(),
              stale: false,
            });
        }
      });
    }),
  );
}

function request(containerId: string, query: WidgetQuery) {
  const key = widgetQueryKey(containerId, query);
  const entry = entries.get(key);
  if (entry?.loading) return;
  write(key, { loading: true }, { sourceId: query.sourceId, containerId });
  queue.push({ key, containerId, sourceId: query.sourceId, query });
  timer ??= setTimeout(() => void flush(), BATCH_WINDOW_MS);
}

/** Marks cached results stale so widgets on screen refetch; widgets off screen refetch when they scroll in. */
export function invalidateWidgets(
  filter: { containerId?: string; sourceId?: string; olderThan?: number } = {},
) {
  const cutoff = filter.olderThan ? Date.now() - filter.olderThan : Number.POSITIVE_INFINITY;
  for (const [key, entry] of entries) {
    if (filter.containerId && entry.containerId !== filter.containerId) continue;
    if (filter.sourceId && entry.sourceId !== filter.sourceId) continue;
    if (entry.at > cutoff || entry.stale) continue;
    entries.set(key, { ...entry, stale: true });
    notify(key);
  }
}

export function resetWidgetCache() {
  entries.clear();
  queue = [];
  if (timer) clearTimeout(timer);
  timer = null;
}

const subscribe = (key: string) => (listener: () => void) => {
  const set = listeners.get(key) ?? new Set();
  set.add(listener);
  listeners.set(key, set);
  return () => {
    set.delete(listener);
    if (!set.size) listeners.delete(key);
  };
};

const EMPTY: WidgetEntry = {
  data: null,
  error: null,
  denied: false,
  loading: false,
  at: 0,
  stale: true,
};

/**
 * Loads a widget's aggregate through the batched widgets endpoint. The query is debounced
 * while its settings are being edited, held back until the widget is on screen, and the
 * last good result stays visible while a newer one loads.
 */
export function useWidgetData(
  containerId: string,
  query: WidgetQuery | null,
  active: boolean,
): WidgetEntry & { refreshing: boolean; retry: () => void } {
  const key = query ? widgetQueryKey(containerId, query) : "";
  const [settledKey, setSettledKey] = useState(key);
  const first = useRef(true);
  const lastGood = useRef<WidgetEntry | null>(null);

  useEffect(() => {
    if (first.current || entries.get(key)?.data) {
      first.current = false;
      setSettledKey(key);
      return;
    }
    const timeout = setTimeout(() => setSettledKey(key), QUERY_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [key]);

  const listen = useMemo(() => subscribe(settledKey), [settledKey]);
  const entry = useSyncExternalStore(
    listen,
    () => entries.get(settledKey) ?? EMPTY,
    () => EMPTY,
  );

  const settledQuery = useRef(query);
  if (key === settledKey) settledQuery.current = query;

  useEffect(() => {
    if (!active || !settledKey || !settledQuery.current) return;
    if (entry.loading || (!entry.stale && entry.at)) return;
    request(containerId, settledQuery.current);
  }, [active, settledKey, entry.loading, entry.stale, entry.at, containerId]);

  const retry = useCallback(() => {
    const current = entries.get(settledKey);
    if (current && !current.loading) write(settledKey, { stale: true, error: null });
  }, [settledKey]);

  if (entry.data) lastGood.current = entry;
  const shown = entry.data || entry.error ? entry : (lastGood.current ?? entry);
  return {
    ...shown,
    loading: !shown.data && !shown.error && (entry.loading || key !== settledKey || !entry.at),
    refreshing: entry.loading || key !== settledKey,
    retry,
  };
}
