import {
  type BuilderQuery,
  LABEL_OPS,
  type LabelFilter,
  type QueryOp,
  opDef,
  renderPromQL,
} from "./promql";
import { DEFAULT_RANGE, type TimeRange, normaliseRange } from "./time";

export type GrafanaViz = "timeseries" | "bars" | "stat" | "gauge" | "bargauge" | "table";
export type LineStyle = "line" | "area" | "stacked";
export type Reducer = "last" | "mean" | "max" | "min" | "sum" | "first";
export type LegendMode = "auto" | "bottom" | "right" | "hidden";

export type GrafanaQuery = BuilderQuery & {
  refId: string;
  mode: "builder" | "code";
  /** The PromQL that runs. In builder mode it is rendered from the builder on every change. */
  expr: string;
  /**
   * Grafana's legend format. "" (Auto) names series by the labels that tell them apart,
   * VERBOSE_LEGEND by every label, and anything else is a template such as {{instance}}.
   */
  legend: string;
  hide: boolean;
  /** Range draws the query over time; Instant asks for one value at the end of the range. */
  type: "range" | "instant";
  /** The smallest step between points, such as 1m. Empty lets Grafana choose from the width. */
  minStep: string;
};

export const VERBOSE_LEGEND = "__verbose";

/** A Prometheus duration or one of Grafana's interval variables. */
export const STEP_PATTERN = /^(\d+(ms|[smhdwy]))+$|^\$__\w+$/;

export type Threshold = { value: number; color: ThresholdColor };

export const THRESHOLD_COLORS = ["green", "blue", "purple", "yellow", "orange", "red"] as const;
export type ThresholdColor = (typeof THRESHOLD_COLORS)[number];

export const thresholdHex: Record<ThresholdColor, string> = {
  green: "#2f9e6b",
  blue: "#2383e2",
  purple: "#9065b0",
  yellow: "#cb912f",
  orange: "#d9730d",
  red: "#d44c47",
};

export type GrafanaConfig = {
  title: string;
  /** Shown beside the title as a hint, like a Grafana panel description. */
  description: string;
  /** "" uses the workspace's default data source. */
  datasourceUid: string;
  queries: GrafanaQuery[];
  range: TimeRange;
  viz: GrafanaViz;
  lineStyle: LineStyle;
  unit: UnitId;
  /** null lets the value pick its own precision. */
  decimals: number | null;
  min: number | null;
  max: number | null;
  reducer: Reducer;
  legend: LegendMode;
  /** The base colour, then steps that take over from their value upwards. */
  baseColor: ThresholdColor;
  thresholds: Threshold[];
  /** Seconds between refreshes while the block is on screen; 0 turns it off. */
  refresh: number;
};

export const MAX_QUERIES = 6;

export const REFRESH_OPTIONS = [
  { value: 0, label: "Off" },
  { value: 10, label: "10s" },
  { value: 30, label: "30s" },
  { value: 60, label: "1m" },
  { value: 300, label: "5m" },
  { value: 900, label: "15m" },
  { value: 1800, label: "30m" },
  { value: 3600, label: "1h" },
] as const;

export const VIZ_LABELS: Record<GrafanaViz, string> = {
  timeseries: "Time series",
  bars: "Bar chart",
  stat: "Stat",
  gauge: "Gauge",
  bargauge: "Bar gauge",
  table: "Table",
};

export const REDUCERS: { value: Reducer; label: string }[] = [
  { value: "last", label: "Last" },
  { value: "mean", label: "Mean" },
  { value: "max", label: "Max" },
  { value: "min", label: "Min" },
  { value: "sum", label: "Total" },
  { value: "first", label: "First" },
];

// ---------------------------------------------------------------------------------------------
// Units

export const UNITS = [
  { id: "short", label: "Number" },
  { id: "none", label: "Plain number" },
  { id: "percent", label: "Percent (0–100)" },
  { id: "percentunit", label: "Percent (0.0–1.0)" },
  { id: "bytes", label: "Bytes (IEC)" },
  { id: "decbytes", label: "Bytes (SI)" },
  { id: "Bps", label: "Bytes/sec" },
  { id: "bps", label: "Bits/sec" },
  { id: "s", label: "Seconds" },
  { id: "ms", label: "Milliseconds" },
  { id: "reqps", label: "Requests/sec" },
  { id: "ops", label: "Operations/sec" },
  { id: "celsius", label: "Celsius (°C)" },
] as const;
export type UnitId = (typeof UNITS)[number]["id"];

const round = (value: number, decimals: number | null, auto = 2) => {
  const places = decimals ?? (Math.abs(value) >= 100 ? 0 : Math.abs(value) >= 10 ? 1 : auto);
  return value.toLocaleString(undefined, {
    minimumFractionDigits: decimals ?? 0,
    maximumFractionDigits: places,
  });
};

const scaled = (
  value: number,
  base: number,
  suffixes: string[],
  decimals: number | null,
  join = " ",
) => {
  let v = value;
  let i = 0;
  while (Math.abs(v) >= base && i < suffixes.length - 1) {
    v /= base;
    i++;
  }
  return `${round(v, decimals)}${join}${suffixes[i]}`;
};

function duration(seconds: number, decimals: number | null): string {
  const abs = Math.abs(seconds);
  if (abs === 0) return "0 s";
  if (abs < 1e-3) return `${round(seconds * 1e6, decimals)} µs`;
  if (abs < 1) return `${round(seconds * 1e3, decimals)} ms`;
  if (abs < 60) return `${round(seconds, decimals)} s`;
  if (abs < 3600) return `${round(seconds / 60, decimals)} min`;
  if (abs < 86_400) return `${round(seconds / 3600, decimals)} hour`;
  return `${round(seconds / 86_400, decimals)} day`;
}

export function formatValue(
  value: number | null | undefined,
  unit: string,
  decimals: number | null = null,
): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "No data";
  if (!Number.isFinite(value)) return value > 0 ? "+Inf" : "-Inf";
  switch (unit) {
    case "none":
      return round(value, decimals, 4);
    case "percent":
      return `${round(value, decimals)}%`;
    case "percentunit":
      return `${round(value * 100, decimals)}%`;
    case "bytes":
      return scaled(value, 1024, ["B", "KiB", "MiB", "GiB", "TiB", "PiB"], decimals);
    case "decbytes":
      return scaled(value, 1000, ["B", "kB", "MB", "GB", "TB", "PB"], decimals);
    case "Bps":
      return scaled(value, 1000, ["B/s", "kB/s", "MB/s", "GB/s", "TB/s"], decimals);
    case "bps":
      return scaled(value, 1000, ["b/s", "kb/s", "Mb/s", "Gb/s", "Tb/s"], decimals);
    case "s":
      return duration(value, decimals);
    case "ms":
      return duration(value / 1000, decimals);
    case "reqps":
      return `${scaled(value, 1000, ["", "K", "M", "B"], decimals, "")} req/s`;
    case "ops":
      return `${scaled(value, 1000, ["", "K", "M", "B"], decimals, "")} ops/s`;
    case "celsius":
      return `${round(value, decimals)}°C`;
    default:
      return Math.abs(value) >= 1000
        ? scaled(value, 1000, ["", "K", "Mil", "Bil", "Tri"], decimals, " ").trimEnd()
        : round(value, decimals);
  }
}

// ---------------------------------------------------------------------------------------------
// Series maths

export type SeriesPoint = [number, number | null];
export type Series = {
  refId: string;
  name: string;
  labels: Record<string, string>;
  points: SeriesPoint[];
};

export function reduceSeries(points: SeriesPoint[], reducer: Reducer): number | null {
  const values = points
    .map((p) => p[1])
    .filter((v): v is number => v !== null && Number.isFinite(v));
  if (!values.length) return null;
  switch (reducer) {
    case "first":
      return values[0]!;
    case "last":
      return values[values.length - 1]!;
    case "max":
      return Math.max(...values);
    case "min":
      return Math.min(...values);
    case "sum":
      return values.reduce((a, b) => a + b, 0);
    case "mean":
      return values.reduce((a, b) => a + b, 0) / values.length;
  }
}

export function colorForValue(
  value: number | null,
  base: ThresholdColor,
  thresholds: Threshold[],
): string {
  let color: ThresholdColor = base;
  if (value === null) return thresholdHex[color];
  for (const t of [...thresholds].sort((a, b) => a.value - b.value))
    if (value >= t.value) color = t.color;
  return thresholdHex[color];
}

/** Grafana's {{label}} legend templates, falling back to the series' own name. */
export function formatLegend(template: string, labels: Record<string, string>, fallback: string) {
  if (!template.trim()) return fallback;
  return template.replace(
    /\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g,
    (_, name) => labels[name] ?? "",
  );
}

/** What Grafana should be sent as legendFormat: nothing for Auto and Verbose. */
export const legendFormatFor = (legend: string): string | undefined =>
  legend && legend !== VERBOSE_LEGEND ? legend : undefined;

/**
 * Grafana's Auto legend: name each series by the labels that differ between the series of
 * one query, so "{instance="a", job="api"}" and "{instance="b", job="api"}" read "a" and "b".
 */
export function autoNames(labelSets: Record<string, string>[], fallback: string): string[] {
  if (labelSets.length <= 1)
    return labelSets.map((l) => (Object.keys(l).length ? seriesName(l) : fallback));
  const keys = new Set(labelSets.flatMap((l) => Object.keys(l)));
  const varying = [...keys].filter((k) => new Set(labelSets.map((l) => l[k] ?? "")).size > 1);
  if (!varying.length) return labelSets.map((l) => seriesName(l));
  return labelSets.map((l) =>
    varying.length === 1
      ? (l[varying[0]!] ?? "")
      : varying.map((k) => `${k}=${l[k] ?? ""}`).join(", "),
  );
}

export function seriesName(labels: Record<string, string>): string {
  const { __name__: metric, ...rest } = labels;
  const pairs = Object.entries(rest).map(([k, v]) => `${k}="${v}"`);
  if (!pairs.length) return metric ?? "Value";
  return `${metric ?? ""}{${pairs.join(", ")}}`;
}

// ---------------------------------------------------------------------------------------------
// Config

export const refIdFor = (index: number) =>
  index < 26 ? String.fromCharCode(65 + index) : `Q${index + 1}`;

export function newQuery(index: number, expr = ""): GrafanaQuery {
  return {
    refId: refIdFor(index),
    mode: "builder",
    metric: "",
    labels: [],
    ops: [],
    expr,
    legend: "",
    hide: false,
    type: "range",
    minStep: "",
  };
}

export const DEFAULT_CONFIG: GrafanaConfig = {
  title: "",
  description: "",
  datasourceUid: "",
  queries: [newQuery(0)],
  range: DEFAULT_RANGE,
  viz: "timeseries",
  lineStyle: "line",
  unit: "short",
  decimals: null,
  min: null,
  max: null,
  reducer: "last",
  legend: "auto",
  baseColor: "green",
  // None by default: a fixed step only makes sense once the unit is known.
  thresholds: [],
  refresh: 0,
};

const isRecord = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max = 500) => (typeof v === "string" ? v.slice(0, max) : "");
const finite = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const oneOf = <T extends string>(v: unknown, values: readonly T[], fallback: T): T =>
  values.includes(v as T) ? (v as T) : fallback;

function normaliseLabels(raw: unknown): LabelFilter[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(isRecord)
    .slice(0, 20)
    .map((l) => ({
      label: str(l.label, 100),
      op: oneOf(l.op, LABEL_OPS, "="),
      value: str(l.value, 500),
    }));
}

function normaliseOps(raw: unknown): QueryOp[] {
  if (!Array.isArray(raw)) return [];
  const out: QueryOp[] = [];
  for (const op of raw.filter(isRecord).slice(0, 20)) {
    if (!opDef(String(op.id))) continue;
    const next: QueryOp = { id: String(op.id) };
    if (typeof op.range === "string") next.range = op.range.slice(0, 40);
    if (Array.isArray(op.by))
      next.by = op.by.filter((b: unknown) => typeof b === "string").slice(0, 20);
    if (op.without === true) next.without = true;
    if (finite(op.param) !== null) next.param = op.param;
    out.push(next);
  }
  return out;
}

export function normaliseQuery(raw: unknown, index: number): GrafanaQuery {
  const q = isRecord(raw) ? raw : {};
  const query: GrafanaQuery = {
    refId: str(q.refId, 8) || refIdFor(index),
    mode: q.mode === "code" ? "code" : "builder",
    metric: str(q.metric, 200),
    labels: normaliseLabels(q.labels),
    ops: normaliseOps(q.ops),
    expr: str(q.expr, 8000),
    legend: str(q.legend, 200),
    hide: q.hide === true,
    type: q.type === "instant" ? "instant" : "range",
    minStep: typeof q.minStep === "string" && STEP_PATTERN.test(q.minStep) ? q.minStep : "",
  };
  if (query.mode === "builder") query.expr = renderPromQL(query);
  return query;
}

/** Reads a block's stored config, filling gaps and dropping anything malformed. */
export function parseConfig(raw: unknown): GrafanaConfig {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = raw ? JSON.parse(raw) : {};
    } catch {
      value = {};
    }
  }
  const c = isRecord(value) ? value : {};
  const queries = Array.isArray(c.queries)
    ? c.queries.slice(0, MAX_QUERIES).map(normaliseQuery)
    : DEFAULT_CONFIG.queries;
  const thresholds = Array.isArray(c.thresholds)
    ? c.thresholds
        .filter(isRecord)
        .filter((t) => finite(t.value) !== null)
        .slice(0, 10)
        .map((t) => ({ value: t.value as number, color: oneOf(t.color, THRESHOLD_COLORS, "red") }))
    : DEFAULT_CONFIG.thresholds;
  return {
    title: str(c.title, 200),
    description: str(c.description, 1000),
    datasourceUid: str(c.datasourceUid, 100),
    queries: queries.length ? queries : [newQuery(0)],
    range: normaliseRange(c.range),
    viz: oneOf(c.viz, Object.keys(VIZ_LABELS) as GrafanaViz[], "timeseries"),
    lineStyle: oneOf(c.lineStyle, ["line", "area", "stacked"] as const, "line"),
    unit: oneOf(
      c.unit,
      UNITS.map((u) => u.id),
      "short",
    ),
    decimals: finite(c.decimals) === null ? null : Math.max(0, Math.min(6, Math.round(c.decimals))),
    min: finite(c.min),
    max: finite(c.max),
    reducer: oneOf(
      c.reducer,
      REDUCERS.map((r) => r.value),
      "last",
    ),
    legend: oneOf(c.legend, ["auto", "bottom", "right", "hidden"] as const, "auto"),
    baseColor: oneOf(c.baseColor, THRESHOLD_COLORS, "green"),
    thresholds,
    refresh: REFRESH_OPTIONS.some((r) => r.value === c.refresh) ? (c.refresh as number) : 0,
  };
}

export const serializeConfig = (config: GrafanaConfig): string => JSON.stringify(config);

/** The queries that run: visible, non-empty, in order. */
export const runnableQueries = (config: GrafanaConfig) =>
  config.queries.filter((q) => !q.hide && q.expr.trim());

/** A link that opens the block's first query in Grafana's Explore. */
export function exploreUrl(base: string, datasourceUid: string, config: GrafanaConfig): string {
  const queries = runnableQueries(config).map((q) => ({
    refId: q.refId,
    expr: q.expr,
    legendFormat: legendFormatFor(q.legend),
    datasource: { uid: datasourceUid },
    ...(q.type === "instant" ? { instant: true, range: false } : {}),
    ...(q.minStep ? { interval: q.minStep } : {}),
  }));
  const pane = {
    datasource: datasourceUid,
    queries,
    range: { from: config.range.from, to: config.range.to },
  };
  return `${base}/explore?schemaVersion=1&panes=${encodeURIComponent(JSON.stringify({ a: pane }))}`;
}
