"use client";

import { ApiError, apiGet, apiPost, workspaceHeaders } from "@/lib/fetcher";
import { type GrafanaConfig, type Series, runnableQueries } from "@/lib/grafana/config";
import { resolveRange } from "@/lib/grafana/time";
import { useCallback, useEffect, useRef, useState } from "react";

export type GrafanaStatus =
  | { state: "loading" }
  | { state: "ready"; url: string; defaultDatasourceUid: string | null }
  | { state: "unconfigured" }
  /** Signed out (a published page) or a guest: queries are for workspace members. */
  | { state: "denied" }
  | { state: "error"; message: string };

export type Datasource = { uid: string; name: string; type: string; isDefault: boolean };

// One request per page, however many Grafana blocks it holds.
let statusPromise: Promise<GrafanaStatus> | null = null;
let statusAt = 0;

function loadStatus(): Promise<GrafanaStatus> {
  if (statusPromise && Date.now() - statusAt < 60_000) return statusPromise;
  statusAt = Date.now();
  statusPromise = apiGet<{
    configured: boolean;
    url: string | null;
    defaultDatasourceUid: string | null;
  }>("/api/grafana")
    .then(
      (s): GrafanaStatus =>
        s.configured && s.url
          ? { state: "ready", url: s.url, defaultDatasourceUid: s.defaultDatasourceUid }
          : { state: "unconfigured" },
    )
    .catch((e): GrafanaStatus => {
      statusPromise = null;
      if (e instanceof ApiError && (e.status === 401 || e.status === 403 || e.status === 404))
        return { state: "denied" };
      return { state: "error", message: (e as Error).message || "Couldn’t reach Easel" };
    });
  return statusPromise;
}

/** Forgets the cached status, after an admin changes the connection. */
export function resetGrafanaStatus() {
  statusPromise = null;
  datasourcesPromise = null;
}

export function useGrafanaStatus(): GrafanaStatus {
  const [status, setStatus] = useState<GrafanaStatus>({ state: "loading" });
  useEffect(() => {
    let live = true;
    void loadStatus().then((s) => live && setStatus(s));
    return () => {
      live = false;
    };
  }, []);
  return status;
}

let datasourcesPromise: Promise<Datasource[]> | null = null;

export function useDatasources(enabled: boolean) {
  const [list, setList] = useState<Datasource[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    datasourcesPromise ??= apiGet<{ datasources: Datasource[] }>("/api/grafana/datasources")
      .then((r) => r.datasources)
      .catch((e) => {
        datasourcesPromise = null;
        throw e;
      });
    datasourcesPromise.then(
      (d) => live && setList(d),
      (e) => live && setError((e as Error).message),
    );
    return () => {
      live = false;
    };
  }, [enabled]);
  return { datasources: list, error };
}

// ---------------------------------------------------------------------------------------------
// Prometheus metadata, through the allow-listed passthrough.

export const promBase = (uid: string) => `/api/grafana/prom/${encodeURIComponent(uid || "-")}`;

/** fetch() with the workspace header, for clients that build their own requests. */
export const workspaceFetch: typeof fetch = (input, init) =>
  fetch(input, { ...init, headers: { ...workspaceHeaders(), ...(init?.headers ?? {}) } });

const metaCache = new Map<string, { at: number; value: Promise<unknown> }>();

async function promGet<T>(
  uid: string,
  path: string,
  params: Record<string, string | string[]> = {},
) {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params))
    for (const item of Array.isArray(v) ? v : [v]) if (item) search.append(k, item);
  const url = `${promBase(uid)}/${path}${search.size ? `?${search}` : ""}`;
  const hit = metaCache.get(url);
  if (hit && Date.now() - hit.at < 60_000) return hit.value as Promise<T>;
  const value = apiGet<{ status: string; data: T; error?: string }>(url).then((r) => {
    if (r.status !== "success") throw new Error(r.error || "Prometheus returned an error");
    return r.data;
  });
  value.catch(() => metaCache.delete(url));
  metaCache.set(url, { at: Date.now(), value });
  return value;
}

const lookback = () => {
  const end = Math.floor(Date.now() / 1000);
  return { start: String(end - 12 * 3600), end: String(end) };
};

export const fetchMetricNames = (uid: string) =>
  promGet<string[]>(uid, "api/v1/label/__name__/values", lookback());

export const fetchMetricMetadata = (uid: string) =>
  promGet<Record<string, { type: string; help: string; unit?: string }[]>>(uid, "api/v1/metadata", {
    limit: "5000",
  }).catch(() => ({}) as Record<string, { type: string; help: string }[]>);

export const fetchLabelNames = (uid: string, selector: string) =>
  promGet<string[]>(uid, "api/v1/labels", {
    ...lookback(),
    ...(selector ? { "match[]": selector } : {}),
  });

export const fetchLabelValues = (uid: string, label: string, selector: string) =>
  promGet<string[]>(uid, `api/v1/label/${encodeURIComponent(label)}/values`, {
    ...lookback(),
    ...(selector ? { "match[]": selector } : {}),
  });

// ---------------------------------------------------------------------------------------------
// Running queries

type QueryResult = {
  series: Series[];
  errors: { refId: string; message: string }[];
  truncated: boolean;
  /** The window Grafana was asked for, snapped to the step. */
  window: { from: number; to: number };
};

export type QueryState = {
  data: QueryResult | null;
  loading: boolean;
  error: string | null;
  fetchedAt: number | null;
  /** How long the last query took, round trip, in milliseconds. */
  tookMs: number | null;
};

const resultCache = new Map<string, { at: number; value: QueryResult }>();

/**
 * Runs a block's queries. It waits until the block is on screen, re-runs when the queries or
 * range change, and, with auto-refresh on, re-runs while the block and tab stay visible.
 */
export function useGrafanaQuery(
  config: GrafanaConfig,
  options: {
    enabled: boolean;
    node: HTMLElement | null;
    width: number;
    /** Wait this long after a change before running, while someone is typing a query. */
    debounceMs?: number;
  },
) {
  const queries = runnableQueries(config).map((q) => ({
    refId: q.refId,
    expr: q.expr,
    legend: q.legend,
    ...(q.type === "instant" ? { instant: true } : {}),
    ...(q.minStep ? { minStep: q.minStep } : {}),
  }));
  // Points follow the width in steps of 200px, so resizing a column doesn't refetch on every
  // pixel, and nothing runs until the block has been measured.
  const measured = options.width > 0;
  const maxDataPoints = Math.max(100, Math.min(1600, Math.ceil(options.width / 200) * 200));
  const key = JSON.stringify([
    config.datasourceUid,
    config.range.from,
    config.range.to,
    queries,
    maxDataPoints,
  ]);
  const [state, setState] = useState<QueryState>(() => {
    const hit = resultCache.get(key);
    return {
      data: hit?.value ?? null,
      loading: false,
      error: null,
      fetchedAt: hit?.at ?? null,
      tookMs: null,
    };
  });
  const [visible, setVisible] = useState(false);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);

  useEffect(() => {
    const node = options.node;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting), {
      rootMargin: "200px",
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [options.node]);

  const refetch = useCallback(() => {
    resultCache.delete(key);
    setTick((t) => t + 1);
  }, [key]);

  useEffect(() => {
    if (!options.enabled || !visible || !measured) return;
    if (!queries.length) {
      setState({ data: null, loading: false, error: null, fetchedAt: null, tookMs: null });
      return;
    }
    const hit = resultCache.get(key);
    if (hit && Date.now() - hit.at < 15_000) {
      setState((s) => ({ ...s, data: hit.value, loading: false, error: null, fetchedAt: hit.at }));
      return;
    }
    const id = ++seq.current;
    const timer = setTimeout(async () => {
      // Relative ranges ("now-6h") are worked out at the moment they run, in the viewer's
      // time zone, so "Today" means the viewer's today.
      const window = resolveRange(config.range);
      if (!window) {
        setState((s) => ({ ...s, loading: false, error: "This time range isn’t valid" }));
        return;
      }
      setState((s) => ({ ...s, loading: true }));
      const started = performance.now();
      try {
        const value = await apiPost<QueryResult>("/api/grafana/query", {
          datasourceUid: config.datasourceUid,
          queries,
          from: window.from,
          to: window.to,
          maxDataPoints,
        });
        if (id !== seq.current) return;
        resultCache.set(key, { at: Date.now(), value });
        if (resultCache.size > 100) resultCache.delete(resultCache.keys().next().value!);
        setState({
          data: value,
          loading: false,
          error: null,
          fetchedAt: Date.now(),
          tookMs: Math.round(performance.now() - started),
        });
      } catch (e) {
        if (id !== seq.current) return;
        setState((s) => ({ ...s, loading: false, error: (e as Error).message || "Query failed" }));
      }
    }, options.debounceMs ?? 0);
    return () => clearTimeout(timer);
  }, [key, options.enabled, visible, measured, tick]);

  // Auto-refresh while on screen and the tab is in front.
  useEffect(() => {
    if (!options.enabled || !visible || !config.refresh) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refetch();
    }, config.refresh * 1000);
    return () => clearInterval(timer);
  }, [options.enabled, visible, config.refresh, refetch]);

  return { ...state, refetch, hasQueries: queries.length > 0 };
}
