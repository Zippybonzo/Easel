import { numberFrag, numberMatches, numberOperators } from "./_util";
import type { PropertyCore } from "./registry.types";

export type NumberFormat =
  | "number"
  | "number_with_commas"
  | "percent"
  | "currency_gbp"
  | "currency_usd"
  | "currency_eur"
  | "currency_jpy"
  | "currency_cad"
  | "currency_aud"
  | "ratio";

export type NumberConfig = {
  format: NumberFormat;
  showAs: "number" | "bar" | "ring";
  color: string;
  divideBy: number;
  precision?: number | null;
};
export type NumberValue = number | null;

const currency: Record<string, string> = {
  currency_gbp: "GBP",
  currency_usd: "USD",
  currency_eur: "EUR",
  currency_jpy: "JPY",
  currency_cad: "CAD",
  currency_aud: "AUD",
};

export function formatNumber(v: number | null, cfg: NumberConfig): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "";
  const precision = cfg.precision ?? undefined;
  switch (cfg.format) {
    case "number":
      return precision != null ? v.toFixed(precision) : String(v);
    case "number_with_commas":
      return v.toLocaleString("en-GB", {
        minimumFractionDigits: precision ?? 0,
        maximumFractionDigits: precision ?? 6,
      });
    case "percent":
      return `${(v * 100).toLocaleString("en-GB", { maximumFractionDigits: precision ?? 2 })}%`;
    case "ratio":
      return `${v.toLocaleString("en-GB")} : 1`;
    default:
      return v.toLocaleString("en-GB", {
        style: "currency",
        currency: currency[cfg.format] ?? "GBP",
        maximumFractionDigits: precision ?? 2,
      });
  }
}

export function formatLooseNumber(
  v: number,
  cfg: { numberFormat?: string; precision?: number | null } | undefined,
): string {
  return formatNumber(v, {
    format: (cfg?.numberFormat ?? "number") as NumberFormat,
    showAs: "number",
    color: "blue",
    divideBy: 0,
    precision: cfg?.precision ?? null,
  });
}

export const numberProperty: PropertyCore<NumberConfig, NumberValue> = {
  id: "number",
  label: "Number",
  icon: "Hash",
  group: "basic",
  defaultConfig: () => ({ format: "number", showAs: "number", color: "blue", divideBy: 0 }),
  empty: () => null,
  isEmpty: (v) => v === null || v === undefined || Number.isNaN(v as number),
  toText: (v, cfg) => formatNumber(v, cfg),
  toNumber: (v) => (v === null || v === undefined || Number.isNaN(v) ? null : v),
  parse: (input) => {
    // "3,50" and "1.234,56" are European decimals; "1,234" stays a thousand.
    let text = input.trim();
    // Accounting negatives: "(4)" and "($1,200)" are -4 and -1200.
    const accounting = /^\(.*\)$/.test(text);
    if (accounting) text = text.slice(1, -1);
    const bare = text.replace(/[\s£$€¥]/g, "").replace(/%$/, "");
    const european = /^[-+]?\d+,\d{1,2}$/.test(bare) || /^[-+]?\d{1,3}(\.\d{3})+,\d+$/.test(bare);
    const cleaned = european ? bare.replace(/\./g, "").replace(",", ".") : bare.replace(/,/g, "");
    if (cleaned === "") return null;
    // Plain decimals only: Number() alone would accept "0x10", "Infinity" and "0b1".
    if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(cleaned)) return undefined;
    const n = Number(cleaned);
    if (!Number.isFinite(n)) return undefined;
    const value = text.endsWith("%") ? n / 100 : n;
    return accounting ? -value : value;
  },
  validate: (v) => {
    if (v === null || v === undefined || v === "") return { ok: true, value: null };
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? { ok: true, value: n } : { ok: false, error: "Must be a number" };
  },
  serialise: (v, cfg) => ({
    json: v,
    text: formatNumber(v, cfg),
    number: v ?? null,
    date: null,
    dateEnd: null,
  }),
  filterOperators: numberOperators,
  compile: (ctx) => numberFrag(ctx),
  matches: (v, ctx) => numberMatches(v ?? null, ctx),
  sortKey: (v) => v ?? null,
  aggregations: [
    "none",
    "count_all",
    "count_values",
    "count_unique_values",
    "count_empty",
    "count_not_empty",
    "percent_empty",
    "percent_not_empty",
    "sum",
    "average",
    "median",
    "min",
    "max",
    "range",
  ],
  groupKeys: (v, cfg) => {
    if (v === null || v === undefined) return [{ key: "", label: "Empty" }];
    const size = 10;
    const lo = Math.floor(v / size) * size;
    return [{ key: `${lo}`, label: `${formatNumber(lo, cfg)} – ${formatNumber(lo + size, cfg)}` }];
  },
  formSupported: true,
};
