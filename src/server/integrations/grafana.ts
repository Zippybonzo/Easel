import { AppError, badRequest } from "@/lib/errors";
import type { Series } from "@/lib/grafana/config";
import { autoNames, formatLegend, legendFormatFor, seriesName } from "@/lib/grafana/config";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { localCached, localDelete, localGet, localSet } from "../cache/local";
import { db } from "../db/client";
import { workspaceGrafana } from "../db/schema";
import { assertPublicHttpUrl } from "../safe-fetch";

export type GrafanaConnection = {
  url: string;
  token: string;
  defaultDatasourceUid: string | null;
  updatedAt: string;
};

export type GrafanaDatasource = { uid: string; name: string; type: string; isDefault: boolean };

const CONFIG_TTL_MS = 60_000;
const cacheKey = (workspaceId: string) => `grafana:conn:${workspaceId}`;

export async function getGrafanaConnection(workspaceId: string): Promise<GrafanaConnection | null> {
  const cached = localGet<GrafanaConnection | null>(cacheKey(workspaceId));
  if (cached !== undefined) return cached;
  const row = await db().query.workspaceGrafana.findFirst({
    where: eq(workspaceGrafana.workspaceId, workspaceId),
  });
  const conn = row
    ? {
        url: row.url,
        token: row.token,
        defaultDatasourceUid: row.defaultDatasourceUid,
        updatedAt: row.updatedAt,
      }
    : null;
  localSet(cacheKey(workspaceId), conn, CONFIG_TTL_MS);
  return conn;
}

/** "…" plus the token's last four characters, so admins can tell tokens apart. */
export const tokenHint = (token: string) => `…${token.slice(-4)}`;

/**
 * Checks and tidies an admin-entered Grafana address: http(s), a public host, no credentials,
 * and no query or fragment. Any port is fine, since Grafana's own default is 3000.
 */
export function normaliseGrafanaUrl(raw: string): string {
  const url = assertPublicHttpUrl(raw.trim(), { anyPort: true });
  url.search = "";
  url.hash = "";
  // Drop paths people paste from the address bar, keeping a sub-path Grafana is served under.
  const path = url.pathname
    .replace(/\/(d|d-solo|dashboards|explore|login|alerting|connections|a)(\/.*)?$/, "")
    .replace(/\/+$/, "");
  return `${url.origin}${path}`;
}

export async function saveGrafanaConnection(
  workspaceId: string,
  userId: string,
  input: { url: string; token: string; defaultDatasourceUid: string | null },
): Promise<void> {
  const now = nowIso();
  await db()
    .insert(workspaceGrafana)
    .values({
      workspaceId,
      url: input.url,
      token: input.token,
      defaultDatasourceUid: input.defaultDatasourceUid,
      updatedBy: userId,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: workspaceGrafana.workspaceId,
      set: {
        url: input.url,
        token: input.token,
        defaultDatasourceUid: input.defaultDatasourceUid,
        updatedBy: userId,
        updatedAt: now,
      },
    });
  localDelete(cacheKey(workspaceId));
}

export async function deleteGrafanaConnection(workspaceId: string): Promise<void> {
  await db().delete(workspaceGrafana).where(eq(workspaceGrafana.workspaceId, workspaceId));
  localDelete(cacheKey(workspaceId));
}

// ---------------------------------------------------------------------------------------------
// Talking to Grafana

/** Carries Grafana's own status so callers can tell a missing endpoint from a refusal. */
export class GrafanaError extends AppError {
  constructor(
    readonly upstreamStatus: number,
    message: string,
  ) {
    // Grafana's own 401 means the saved token is bad, not that the Easel user is signed out,
    // so everything but a 404 surfaces as an upstream failure the client won't act on.
    super(upstreamStatus === 404 ? "not_found" : "upstream_failed", message);
  }
}

const grafanaError = (status: number, message: string) => new GrafanaError(status, message);

/** Names Easel in Grafana's logs and keeps proxies in front of Grafana from rejecting it. */
export const GRAFANA_USER_AGENT = "Easel-Grafana/1.0";

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

async function readCapped(res: Response): Promise<string> {
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_RESPONSE_BYTES) {
    await res.body?.cancel();
    throw grafanaError(502, "Grafana sent back more data than a block can show. Narrow the query.");
  }
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => {});
      throw grafanaError(
        502,
        "Grafana sent back more data than a block can show. Narrow the query.",
      );
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function describeFailure(status: number, body: string): string {
  let detail = "";
  try {
    const parsed = JSON.parse(body);
    detail = String(parsed?.message ?? parsed?.error ?? "");
  } catch {}
  if (status === 401)
    return "Grafana rejected this workspace’s token. An admin can replace it in Settings → Connections.";
  if (status === 403)
    return "The Grafana token can’t read this. Give its service account the Viewer role or access to the data source.";
  if (status === 404) return detail || "Grafana couldn’t find that.";
  return detail
    ? `Grafana: ${detail.slice(0, 300)}`
    : `Grafana answered with an error (${status}).`;
}

export async function grafanaRequest(
  conn: Pick<GrafanaConnection, "url" | "token">,
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown; timeoutMs?: number } = {},
): Promise<{ status: number; text: string }> {
  // Re-checked on every call: the stored address passed this check when saved, but the guard
  // list can tighten after that.
  const url = assertPublicHttpUrl(`${conn.url}${path}`, { anyPort: true });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 15_000);
  try {
    const res = await fetch(url.href, {
      method: init.method ?? "GET",
      headers: {
        authorization: `Bearer ${conn.token}`,
        accept: "application/json",
        // Workers send no User-Agent of their own, and Cloudflare's Browser Integrity Check
        // blocks requests without one when Grafana sits behind Cloudflare.
        "user-agent": GRAFANA_USER_AGENT,
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      // Never follow a redirect: it would carry the bearer token to wherever it points.
      redirect: "manual",
      signal: controller.signal,
    });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      throw grafanaError(
        502,
        "Grafana redirected the request. Check the address, including any sub-path it is served under.",
      );
    }
    return { status: res.status, text: await readCapped(res) };
  } catch (error) {
    if (error instanceof AppError) throw error;
    if ((error as Error)?.name === "AbortError")
      throw grafanaError(504, "Grafana took too long to answer.");
    throw grafanaError(502, "Couldn’t reach Grafana. Check the address and that it is public.");
  } finally {
    clearTimeout(timer);
  }
}

export async function grafanaJson<T>(
  conn: Pick<GrafanaConnection, "url" | "token">,
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown; timeoutMs?: number } = {},
): Promise<T> {
  const { status, text } = await grafanaRequest(conn, path, init);
  if (status < 200 || status >= 300) throw grafanaError(status, describeFailure(status, text));
  try {
    return JSON.parse(text) as T;
  } catch {
    throw grafanaError(
      502,
      "Grafana answered with something that isn’t JSON. Is this the right address?",
    );
  }
}

/** Data source types that speak PromQL. */
export const isPromDatasource = (type: string) =>
  /prometheus|victoriametrics|mimir|cortex|thanos/i.test(type);

/**
 * The PromQL data sources the token can use. /api/datasources needs datasources:read, which a
 * Viewer service account lacks, so it falls back to the boot settings every signed-in Grafana
 * user can read, which list the data sources that user may query.
 */
export async function listDatasources(
  conn: Pick<GrafanaConnection, "url" | "token">,
): Promise<GrafanaDatasource[]> {
  type Raw = { uid?: string; name?: string; type?: string; isDefault?: boolean };
  let raw: Raw[];
  try {
    raw = await grafanaJson<Raw[]>(conn, "/api/datasources");
  } catch (error) {
    if (!(error instanceof GrafanaError) || error.upstreamStatus !== 403) throw error;
    const boot = await grafanaJson<{ datasources?: Record<string, Raw> }>(
      conn,
      "/api/frontend/settings",
    );
    raw = Object.values(boot.datasources ?? {});
  }
  return raw
    .filter((d) => d.uid && d.type && isPromDatasource(d.type))
    .map((d) => ({ uid: d.uid!, name: d.name ?? d.uid!, type: d.type!, isDefault: !!d.isDefault }))
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
}

export async function cachedDatasources(
  workspaceId: string,
  conn: GrafanaConnection,
): Promise<GrafanaDatasource[]> {
  return localCached(`grafana:ds:${workspaceId}:${conn.updatedAt}`, 60_000, () =>
    listDatasources(conn),
  );
}

/** Picks the data source a block asked for, the workspace default, or Grafana's default. */
export async function resolveDatasource(
  workspaceId: string,
  conn: GrafanaConnection,
  wanted: string | undefined,
): Promise<GrafanaDatasource> {
  const all = await cachedDatasources(workspaceId, conn);
  // A block that names a data source gets that one or an error, never a quiet substitute that
  // would chart someone else's numbers under its title.
  if (wanted) {
    const named = all.find((d) => d.uid === wanted);
    if (!named)
      throw grafanaError(
        404,
        "This chart’s data source isn’t in Grafana any more, or the workspace’s token can’t use it.",
      );
    return named;
  }
  const found =
    (conn.defaultDatasourceUid && all.find((d) => d.uid === conn.defaultDatasourceUid)) || all[0];
  if (!found) throw grafanaError(404, "Grafana has no Prometheus data sources this token can use.");
  return found;
}

// ---------------------------------------------------------------------------------------------
// Metadata passthrough (labels, values, series, metadata) for the builder and autocomplete.

const PROM_PATH =
  /^api\/v1\/(labels|series|metadata|status\/buildinfo|label\/[A-Za-z_][A-Za-z0-9_]*\/values)$/;
const PROM_PARAMS = new Set(["match[]", "start", "end", "limit", "metric"]);

export function promPassthroughPath(path: string, search: URLSearchParams): string {
  if (!PROM_PATH.test(path)) throw badRequest("That Prometheus endpoint isn’t available here");
  const params = new URLSearchParams();
  for (const [key, value] of search)
    if (PROM_PARAMS.has(key)) params.append(key, value.slice(0, 2000));
  const qs = params.toString();
  if (qs.length > 6000) throw badRequest("Request too long");
  return qs ? `${path}?${qs}` : path;
}

/**
 * Asks the data source's Prometheus API. Grafana serves it under /resources for current
 * versions; older ones only through the data source proxy.
 */
export async function promResource(
  conn: GrafanaConnection,
  datasourceUid: string,
  pathAndQuery: string,
): Promise<{ status: number; text: string }> {
  const uid = encodeURIComponent(datasourceUid);
  const first = await grafanaRequest(conn, `/api/datasources/uid/${uid}/resources/${pathAndQuery}`);
  if (first.status !== 404) return first;
  return grafanaRequest(conn, `/api/datasources/proxy/uid/${uid}/${pathAndQuery}`);
}

// ---------------------------------------------------------------------------------------------
// Queries

export type QueryInput = {
  refId: string;
  expr: string;
  legend: string;
  instant?: boolean;
  minStep?: string;
};

type Frame = {
  schema?: {
    name?: string;
    refId?: string;
    fields?: {
      name?: string;
      type?: string;
      labels?: Record<string, string>;
      config?: { displayNameFromDS?: string; displayName?: string };
    }[];
  };
  data?: { values?: unknown[][] };
};

type DsQueryResponse = {
  results?: Record<string, { status?: number; error?: string; frames?: Frame[] }>;
};

const MAX_SERIES = 120;

/**
 * Flattens Grafana data frames into one series per number field, named the way the query's
 * legend asks: Auto (the labels that tell its series apart), Verbose (every label), or a
 * custom {{label}} template.
 */
export function framesToSeries(refId: string, frames: Frame[], legend: string): Series[] {
  const out: (Series & { fallback: string; fromDs: string | undefined })[] = [];
  for (const frame of frames) {
    const fields = frame.schema?.fields ?? [];
    const values = frame.data?.values ?? [];
    const timeIndex = fields.findIndex((f) => f.type === "time");
    if (timeIndex < 0) continue;
    const times = (values[timeIndex] ?? []) as number[];
    fields.forEach((field, index) => {
      if (index === timeIndex || field.type !== "number") return;
      const column = (values[index] ?? []) as (number | null)[];
      const labels = { ...(field.labels ?? {}) };
      out.push({
        refId,
        name: "",
        labels,
        fallback: frame.schema?.name || field.name || refId,
        fromDs: field.config?.displayNameFromDS || field.config?.displayName,
        points: times.map((t, i) => {
          const v = column[i];
          return [Number(t), typeof v === "number" && Number.isFinite(v) ? v : null];
        }),
      });
    });
  }
  const template = legendFormatFor(legend);
  const auto = !legend
    ? autoNames(
        out.map((s) => s.labels),
        out[0]?.fallback ?? refId,
      )
    : null;
  return out.map(({ fallback, fromDs, ...series }, i) => {
    let name: string;
    if (template) name = fromDs || formatLegend(template, series.labels, fallback);
    else if (auto) name = auto[i] || fallback;
    else name = Object.keys(series.labels).length ? seriesName(series.labels) : fallback;
    return { ...series, name: name || fallback };
  });
}

export async function runQueries(
  conn: GrafanaConnection,
  datasource: GrafanaDatasource,
  queries: QueryInput[],
  window: { from: number; to: number; maxDataPoints: number },
): Promise<{ series: Series[]; errors: { refId: string; message: string }[]; truncated: boolean }> {
  const span = Math.max(1, window.to - window.from);
  const intervalMs = Math.max(1000, Math.ceil(span / window.maxDataPoints / 1000) * 1000);
  const body = {
    from: String(window.from),
    to: String(window.to),
    queries: queries.map((q) => ({
      refId: q.refId,
      datasource: { uid: datasource.uid, type: datasource.type },
      expr: q.expr,
      legendFormat: legendFormatFor(q.legend),
      range: !q.instant,
      instant: !!q.instant,
      format: "time_series",
      intervalMs,
      // Grafana's "Min step": the step never drops below it however wide the chart is.
      ...(q.minStep ? { interval: q.minStep } : {}),
      maxDataPoints: window.maxDataPoints,
    })),
  };
  const { status, text } = await grafanaRequest(conn, "/api/ds/query", {
    method: "POST",
    body,
    timeoutMs: 25_000,
  });
  let parsed: DsQueryResponse;
  try {
    parsed = JSON.parse(text) as DsQueryResponse;
  } catch {
    throw grafanaError(502, describeFailure(status, text));
  }
  // A failing query answers 400 or 500 with per-query errors in `results`; anything without
  // them is a request-level failure.
  if ((status < 200 || status >= 300) && !parsed.results)
    throw grafanaError(status, describeFailure(status, text));
  const series: Series[] = [];
  const errors: { refId: string; message: string }[] = [];
  for (const q of queries) {
    const result = parsed.results?.[q.refId];
    if (!result) continue;
    if (result.error) errors.push({ refId: q.refId, message: result.error.slice(0, 500) });
    series.push(...framesToSeries(q.refId, result.frames ?? [], q.legend));
  }
  return { series: series.slice(0, MAX_SERIES), errors, truncated: series.length > MAX_SERIES };
}
