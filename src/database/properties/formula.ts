import {
  dateFrag,
  dateMatches,
  dateOperators,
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

export type FormulaResultType = "number" | "string" | "boolean" | "date" | "list" | "null";
export type FormulaConfig = {
  expression: string;
  resultType: FormulaResultType;
  numberFormat?: string;
  precision?: number | null;
  divideBy?: number;
  color?: string;
  dateFormat?: string;
  timeFormat?: string;
  showAs?: "number" | "bar" | "ring";
};
export type FormulaValue = any;

export const formulaProperty: PropertyCore<FormulaConfig, FormulaValue> = {
  id: "formula",
  label: "Formula",
  icon: "Sigma",
  group: "computed",
  isComputed: true,
  defaultConfig: () => ({ expression: "", resultType: "null" }),
  empty: () => null,
  isEmpty: (v) => v === null || v === undefined || v === "",
  toText: (v, cfg) => {
    if (v === null || v === undefined) return "";
    if (typeof v === "boolean") return v ? "Yes" : "No";
    if (Array.isArray(v)) return v.map((x) => String(x ?? "")).join(", ");
    if (v instanceof Date) return v.toISOString();
    if (typeof v === "number" && cfg?.numberFormat)
      return formatLooseNumber(v, cfg as { numberFormat?: string; precision?: number | null });
    if (cfg?.resultType === "date" && typeof v === "string" && cfg.dateFormat)
      return formatLooseDate(v, cfg);
    return String(v);
  },
  toNumber: (v) => (typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : null),
  toDate: (v) => {
    if (
      typeof v === "string" &&
      !Number.isNaN(new Date(v).getTime()) &&
      /^\d{4}-\d{2}-\d{2}/.test(v)
    )
      return { start: new Date(v).toISOString() };
    if (v && typeof v === "object" && "start" in v) return v as any;
    return null;
  },
  parse: () => undefined,
  validate: (v) => ({ ok: true, value: v }),
  serialise: (v, cfg) => {
    const text = formulaProperty.toText(v, cfg);
    const num = typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : null;
    const date =
      cfg.resultType === "date" && typeof v === "string" && !Number.isNaN(new Date(v).getTime())
        ? new Date(v).toISOString()
        : null;
    return { json: v ?? null, text, number: num, date, dateEnd: null };
  },
  filterOperators: [...new Set([...textOperators, ...numberOperators, ...dateOperators])] as any,
  compile: (ctx) => {
    switch (ctx.config?.resultType) {
      case "number":
        return numberFrag(ctx);
      case "date":
        return dateFrag(ctx);
      case "boolean": {
        const want = ctx.operand === true || ctx.operand === "true";
        return { sql: `${ctx.alias}.value_number = ?`, params: [want ? 1 : 0] };
      }
      default:
        return textFrag(ctx);
    }
  },
  matches: (v, ctx) => {
    switch (ctx.config?.resultType) {
      case "number":
        return numberMatches(typeof v === "number" ? v : null, ctx);
      case "date":
        return dateMatches(typeof v === "string" ? v : null, ctx);
      case "boolean": {
        const want = ctx.operand === true || ctx.operand === "true";
        return !!v === want;
      }
      default:
        return textMatches(formulaProperty.toText(v, ctx.config), ctx);
    }
  },
  sortKey: (v) =>
    typeof v === "number"
      ? v
      : typeof v === "boolean"
        ? v
          ? 1
          : 0
        : String(v ?? "").toLowerCase(),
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
    "checked",
    "unchecked",
    "percent_checked",
    "earliest_date",
    "latest_date",
    "date_range",
  ],
};
