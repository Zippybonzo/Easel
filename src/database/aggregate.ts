import { propertyType } from "./properties/registry";
import type { LookupCtx } from "./properties/registry.types";
import type { AggregationId, PropertyDTO, RowDTO } from "./types";

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

export function aggregateRows(
  rows: RowDTO[],
  prop: PropertyDTO,
  agg: AggregationId,
  lookup?: LookupCtx,
): unknown {
  const core = propertyType(prop.type);
  const ctx = { ...lookup, options: prop.options, property: prop } as LookupCtx;
  const values = rows.map((r) => r.values[prop.id] ?? core.empty());
  const total = rows.length;
  const nonEmpty = values.filter((v) => !core.isEmpty(v, prop.config));
  const empty = total - nonEmpty.length;
  const numbers = values
    .map((v) => (core.toNumber ? core.toNumber(v, prop.config) : null))
    .filter((n): n is number => n !== null && !Number.isNaN(n));
  const dates = values
    .map((v) => (core.toDate ? core.toDate(v, prop.config) : null))
    .filter((d): d is { start: string; end?: string } => !!d?.start)
    .map((d) => new Date(d.start).getTime());
  const checked = values.filter((v) => v === true).length;

  switch (agg) {
    case "none":
      return null;
    case "count_all":
      return total;
    case "count_values":
      return nonEmpty.length;
    case "count_unique_values":
      return new Set(nonEmpty.map((v) => core.toText(v, prop.config, ctx))).size;
    case "count_empty":
      return empty;
    case "count_not_empty":
      return nonEmpty.length;
    case "percent_empty":
      return total ? empty / total : 0;
    case "percent_not_empty":
      return total ? nonEmpty.length / total : 0;
    case "sum":
      return numbers.reduce((a, b) => a + b, 0);
    case "average":
      return numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : null;
    case "median":
      return median(numbers);
    case "min":
      return numbers.length ? Math.min(...numbers) : null;
    case "max":
      return numbers.length ? Math.max(...numbers) : null;
    case "range":
      return numbers.length ? Math.max(...numbers) - Math.min(...numbers) : null;
    case "earliest_date":
      return dates.length ? new Date(Math.min(...dates)).toISOString() : null;
    case "latest_date":
      return dates.length ? new Date(Math.max(...dates)).toISOString() : null;
    case "date_range":
      return dates.length ? Math.round((Math.max(...dates) - Math.min(...dates)) / 86400000) : null;
    case "checked":
      return checked;
    case "unchecked":
      return total - checked;
    case "percent_checked":
      return total ? checked / total : 0;
    case "percent_unchecked":
      return total ? (total - checked) / total : 0;
    case "percent_per_group": {
      const counts = new Map<string, number>();
      for (const v of values) {
        const key = core.toText(v, prop.config, ctx) || "Empty";
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return Object.fromEntries([...counts].map(([k, n]) => [k, total ? n / total : 0]));
    }
    case "show_original":
      return nonEmpty.map((v) => core.toText(v, prop.config, ctx));
    default:
      return null;
  }
}

export function formatAggregation(agg: AggregationId, value: unknown, prop?: PropertyDTO): string {
  if (value === null || value === undefined) return "";
  if (agg.startsWith("percent")) return `${Math.round(Number(value) * 100)}%`;
  if (agg === "date_range") return `${value} days`;
  if (["earliest_date", "latest_date"].includes(agg))
    return new Date(String(value)).toLocaleDateString("en-GB");
  if (typeof value === "number") {
    if (prop && ["sum", "average", "median", "min", "max", "range"].includes(agg)) {
      const core = propertyType(prop.type);
      if (prop.type === "number") return core.toText(value, prop.config);
    }
    return Number.isInteger(value) ? String(value) : value.toFixed(2);
  }
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export const aggregationShortLabel: Partial<Record<AggregationId, string>> = {
  count_all: "Count",
  count_values: "Values",
  count_unique_values: "Unique",
  count_empty: "Empty",
  count_not_empty: "Not empty",
  percent_empty: "Empty",
  percent_not_empty: "Not empty",
  sum: "Sum",
  average: "Average",
  median: "Median",
  min: "Min",
  max: "Max",
  range: "Range",
  earliest_date: "Earliest",
  latest_date: "Latest",
  date_range: "Range",
  checked: "Checked",
  unchecked: "Unchecked",
  percent_checked: "Checked",
  percent_unchecked: "Unchecked",
};

export function sqlAggregation(agg: AggregationId, alias: string): string | null {
  const v = `${alias}.value_number`;
  const t = `${alias}.value_text`;
  const d = `${alias}.value_date`;
  switch (agg) {
    case "count_all":
      return "COUNT(*)";
    case "count_values":
    case "count_not_empty":
      return `SUM(CASE WHEN ${t} IS NOT NULL AND ${t} <> '' THEN 1 ELSE 0 END)`;
    case "count_unique_values":
      return `COUNT(DISTINCT ${t})`;
    case "count_empty":
      return `SUM(CASE WHEN ${t} IS NULL OR ${t} = '' THEN 1 ELSE 0 END)`;
    case "percent_empty":
      return `AVG(CASE WHEN ${t} IS NULL OR ${t} = '' THEN 1.0 ELSE 0.0 END)`;
    case "percent_not_empty":
      return `AVG(CASE WHEN ${t} IS NOT NULL AND ${t} <> '' THEN 1.0 ELSE 0.0 END)`;
    case "sum":
      return `SUM(${v})`;
    case "average":
      return `AVG(${v})`;
    case "min":
      return `MIN(${v})`;
    case "max":
      return `MAX(${v})`;
    case "range":
      return `MAX(${v}) - MIN(${v})`;
    case "earliest_date":
      return `MIN(${d})`;
    case "latest_date":
      return `MAX(${d})`;
    case "checked":
      return `SUM(CASE WHEN ${v} = 1 THEN 1 ELSE 0 END)`;
    case "unchecked":
      return `SUM(CASE WHEN ${v} IS NULL OR ${v} = 0 THEN 1 ELSE 0 END)`;
    case "percent_checked":
      return `AVG(CASE WHEN ${v} = 1 THEN 1.0 ELSE 0.0 END)`;
    case "percent_unchecked":
      return `AVG(CASE WHEN ${v} IS NULL OR ${v} = 0 THEN 1.0 ELSE 0.0 END)`;
    default:
      return null;
  }
}
