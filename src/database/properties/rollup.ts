import type { AggregationId } from "../types";
import {
  numberFrag,
  numberMatches,
  numberOperators,
  textFrag,
  textMatches,
  textOperators,
} from "./_util";
import { formatLooseDate } from "./date";
import { formatLooseNumber } from "./number";
import type { PropertyCore } from "./registry.types";

export type RollupFunction =
  | AggregationId
  | "show_original"
  | "count_all"
  | "count_values"
  | "count_unique"
  | "count_empty"
  | "count_not_empty"
  | "percent_empty"
  | "percent_not_empty"
  | "earliest_date"
  | "latest_date"
  | "date_range"
  | "checked"
  | "unchecked"
  | "percent_checked"
  | "percent_unchecked";

export type RollupConfig = {
  relationPropertyId: string | null;
  targetPropertyId: string | null;
  function: RollupFunction;
  numberFormat?: string;
  precision?: number | null;
  dateFormat?: string;
  timeFormat?: string;
};
export type RollupValue = any;

export const rollupFunctions: RollupFunction[] = [
  "show_original",
  "count_all",
  "count_values",
  "count_unique",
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
  "earliest_date",
  "latest_date",
  "date_range",
  "checked",
  "unchecked",
  "percent_checked",
  "percent_unchecked",
];

export const rollupProperty: PropertyCore<RollupConfig, RollupValue> = {
  id: "rollup",
  label: "Rollup",
  icon: "Combine",
  group: "computed",
  isComputed: true,
  defaultConfig: () => ({
    relationPropertyId: null,
    targetPropertyId: null,
    function: "count_all",
  }),
  empty: () => null,
  isEmpty: (v) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0),
  toText: (v, cfg) => {
    if (v === null || v === undefined) return "";
    if (Array.isArray(v)) return v.map((x) => String(x ?? "")).join(", ");
    if (typeof v === "boolean") return v ? "Yes" : "No";
    if (typeof v === "number" && cfg?.numberFormat)
      return formatLooseNumber(v, cfg as { numberFormat?: string; precision?: number | null });
    if (
      typeof v === "string" &&
      (cfg?.function === "earliest_date" || cfg?.function === "latest_date")
    )
      return formatLooseDate(v, { dateFormat: cfg.dateFormat, timeFormat: cfg.timeFormat });
    return String(v);
  },
  toNumber: (v) => (typeof v === "number" ? v : null),
  parse: () => undefined,
  validate: (v) => ({ ok: true, value: v }),
  serialise: (v, cfg) => ({
    json: v ?? null,
    text: rollupProperty.toText(v, cfg),
    number: typeof v === "number" ? v : null,
    date: typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? new Date(v).toISOString() : null,
    dateEnd: null,
  }),
  filterOperators: [...new Set([...textOperators, ...numberOperators])] as any,
  compile: (ctx) => (typeof ctx.operand === "number" ? numberFrag(ctx) : textFrag(ctx)),
  matches: (v, ctx) =>
    typeof v === "number"
      ? numberMatches(v, ctx)
      : textMatches(rollupProperty.toText(v, ctx.config), ctx),
  sortKey: (v) => (typeof v === "number" ? v : String(v ?? "").toLowerCase()),
  aggregations: [
    "none",
    "count_all",
    "count_values",
    "count_empty",
    "count_not_empty",
    "sum",
    "average",
    "median",
    "min",
    "max",
    "range",
  ],
};
