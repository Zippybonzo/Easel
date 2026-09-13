import type { CompileCtx, EvalCtx, FilterOperator, SqlFragment } from "./registry.types";

export const escLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

export function textFrag(ctx: CompileCtx, col = "value_text"): SqlFragment | null {
  const a = `${ctx.alias}.${col}`;
  const v = typeof ctx.operand === "string" ? ctx.operand : String(ctx.operand ?? "");
  switch (ctx.operator) {
    case "is":
    case "equals":
      return { sql: `lower(${a}) = lower(?)`, params: [v] };
    case "is_not":
    case "not_equals":
      return { sql: `(${a} IS NULL OR lower(${a}) <> lower(?))`, params: [v] };
    case "contains":
      return { sql: `${a} LIKE ? ESCAPE '\\'`, params: [`%${escLike(v)}%`] };
    case "does_not_contain":
      return { sql: `(${a} IS NULL OR ${a} NOT LIKE ? ESCAPE '\\')`, params: [`%${escLike(v)}%`] };
    case "starts_with":
      return { sql: `${a} LIKE ? ESCAPE '\\'`, params: [`${escLike(v)}%`] };
    case "ends_with":
      return { sql: `${a} LIKE ? ESCAPE '\\'`, params: [`%${escLike(v)}`] };
    case "is_empty":
      return { sql: `(${a} IS NULL OR ${a} = '')`, params: [] };
    case "is_not_empty":
      return { sql: `(${a} IS NOT NULL AND ${a} <> '')`, params: [] };
    default:
      return null;
  }
}

export function textMatches(text: string | null, ctx: EvalCtx): boolean {
  const a = (text ?? "").toLowerCase();
  const b = String(ctx.operand ?? "").toLowerCase();
  switch (ctx.operator) {
    case "is":
    case "equals":
      return a === b;
    case "is_not":
    case "not_equals":
      return a !== b;
    case "contains":
      return a.includes(b);
    case "does_not_contain":
      return !a.includes(b);
    case "starts_with":
      return a.startsWith(b);
    case "ends_with":
      return a.endsWith(b);
    case "is_empty":
      return a === "";
    case "is_not_empty":
      return a !== "";
    default:
      return true;
  }
}

export const textOperators: FilterOperator[] = [
  "is",
  "is_not",
  "contains",
  "does_not_contain",
  "starts_with",
  "ends_with",
  "is_empty",
  "is_not_empty",
];

export const numberOperators: FilterOperator[] = [
  "equals",
  "not_equals",
  "greater_than",
  "less_than",
  "greater_than_or_equal",
  "less_than_or_equal",
  "is_empty",
  "is_not_empty",
];

export const selectOperators: FilterOperator[] = ["is", "is_not", "is_empty", "is_not_empty"];
export const multiOperators: FilterOperator[] = [
  "contains",
  "does_not_contain",
  "is_empty",
  "is_not_empty",
];
export const dateOperators: FilterOperator[] = [
  "is",
  "is_before",
  "is_after",
  "is_on_or_before",
  "is_on_or_after",
  "is_within",
  "is_empty",
  "is_not_empty",
];

export function numberFrag(ctx: CompileCtx, col = "value_number"): SqlFragment | null {
  const a = `${ctx.alias}.${col}`;
  const n = Number(ctx.operand);
  switch (ctx.operator) {
    case "equals":
    case "is":
      return { sql: `${a} = ?`, params: [n] };
    case "not_equals":
    case "is_not":
      return { sql: `(${a} IS NULL OR ${a} <> ?)`, params: [n] };
    case "greater_than":
      return { sql: `${a} > ?`, params: [n] };
    case "less_than":
      return { sql: `${a} < ?`, params: [n] };
    case "greater_than_or_equal":
      return { sql: `${a} >= ?`, params: [n] };
    case "less_than_or_equal":
      return { sql: `${a} <= ?`, params: [n] };
    case "is_empty":
      return { sql: `${a} IS NULL`, params: [] };
    case "is_not_empty":
      return { sql: `${a} IS NOT NULL`, params: [] };
    default:
      return null;
  }
}

export function numberMatches(n: number | null, ctx: EvalCtx): boolean {
  const o = Number(ctx.operand);
  switch (ctx.operator) {
    case "is_empty":
      return n === null || n === undefined || Number.isNaN(n);
    case "is_not_empty":
      return n !== null && n !== undefined && !Number.isNaN(n);
  }
  if (n === null || n === undefined || Number.isNaN(n)) return false;
  switch (ctx.operator) {
    case "equals":
    case "is":
      return n === o;
    case "not_equals":
    case "is_not":
      return n !== o;
    case "greater_than":
      return n > o;
    case "less_than":
      return n < o;
    case "greater_than_or_equal":
      return n >= o;
    case "less_than_or_equal":
      return n <= o;
    default:
      return true;
  }
}

export function jsonArrayFrag(ctx: CompileCtx): SqlFragment | null {
  const a = `${ctx.alias}.value_json`;
  const needle = String(ctx.operand ?? "");
  switch (ctx.operator) {
    case "contains":
    case "is":
      return {
        sql: `EXISTS (SELECT 1 FROM json_each(${a}) je WHERE je.value = ?)`,
        params: [needle],
      };
    case "does_not_contain":
    case "is_not":
      return {
        sql: `(${a} IS NULL OR NOT EXISTS (SELECT 1 FROM json_each(${a}) je WHERE je.value = ?))`,
        params: [needle],
      };
    case "is_empty":
      return { sql: `(${a} IS NULL OR json_array_length(${a}) = 0)`, params: [] };
    case "is_not_empty":
      return { sql: `(${a} IS NOT NULL AND json_array_length(${a}) > 0)`, params: [] };
    default:
      return null;
  }
}

export function arrayMatches(arr: string[] | null | undefined, ctx: EvalCtx): boolean {
  const a = arr ?? [];
  const needle = String(ctx.operand ?? "");
  switch (ctx.operator) {
    case "contains":
    case "is":
      return a.includes(needle);
    case "does_not_contain":
    case "is_not":
      return !a.includes(needle);
    case "is_empty":
      return a.length === 0;
    case "is_not_empty":
      return a.length > 0;
    default:
      return true;
  }
}

export type RelativeDate =
  | { kind: "exact"; value: string }
  | { kind: "today" }
  | { kind: "tomorrow" }
  | { kind: "yesterday" }
  | { kind: "one_week_ago" }
  | { kind: "one_week_from_now" }
  | { kind: "one_month_ago" }
  | { kind: "one_month_from_now" }
  | { kind: "past_week" }
  | { kind: "past_month" }
  | { kind: "past_year" }
  | { kind: "next_week" }
  | { kind: "next_month" }
  | { kind: "next_year" }
  | { kind: "this_week" }
  | { kind: "this_month" }
  | { kind: "this_year" };

const startOfDay = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);
const addMonths = (d: Date, n: number) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, d.getUTCDate()));

export function resolveDateOperand(
  operand: any,
  now: Date,
): { start: Date; end: Date } | { at: Date } | null {
  const spec: RelativeDate =
    typeof operand === "string"
      ? { kind: "exact", value: operand }
      : operand && typeof operand === "object" && "kind" in operand
        ? operand
        : ({ kind: "exact", value: String(operand ?? "") } as RelativeDate);
  const t0 = startOfDay(now);
  switch (spec.kind) {
    case "exact": {
      const d = new Date(spec.value);
      return Number.isNaN(d.getTime()) ? null : { at: d };
    }
    case "today":
      return { start: t0, end: addDays(t0, 1) };
    case "tomorrow":
      return { start: addDays(t0, 1), end: addDays(t0, 2) };
    case "yesterday":
      return { start: addDays(t0, -1), end: t0 };
    case "one_week_ago":
      return { start: addDays(t0, -7), end: addDays(t0, -6) };
    case "one_week_from_now":
      return { start: addDays(t0, 7), end: addDays(t0, 8) };
    case "one_month_ago":
      return { start: addMonths(t0, -1), end: addDays(addMonths(t0, -1), 1) };
    case "one_month_from_now":
      return { start: addMonths(t0, 1), end: addDays(addMonths(t0, 1), 1) };
    case "past_week":
      return { start: addDays(t0, -7), end: addDays(t0, 1) };
    case "past_month":
      return { start: addMonths(t0, -1), end: addDays(t0, 1) };
    case "past_year":
      return { start: addMonths(t0, -12), end: addDays(t0, 1) };
    case "next_week":
      return { start: t0, end: addDays(t0, 8) };
    case "next_month":
      return { start: t0, end: addDays(addMonths(t0, 1), 1) };
    case "next_year":
      return { start: t0, end: addDays(addMonths(t0, 12), 1) };
    case "this_week": {
      const dow = t0.getUTCDay();
      const start = addDays(t0, -dow);
      return { start, end: addDays(start, 7) };
    }
    case "this_month": {
      const start = new Date(Date.UTC(t0.getUTCFullYear(), t0.getUTCMonth(), 1));
      return { start, end: addMonths(start, 1) };
    }
    case "this_year": {
      const start = new Date(Date.UTC(t0.getUTCFullYear(), 0, 1));
      return { start, end: new Date(Date.UTC(t0.getUTCFullYear() + 1, 0, 1)) };
    }
    default:
      return null;
  }
}

export function dateFrag(ctx: CompileCtx, col = "value_date"): SqlFragment | null {
  const a = `${ctx.alias}.${col}`;
  if (ctx.operator === "is_empty") return { sql: `${a} IS NULL`, params: [] };
  if (ctx.operator === "is_not_empty") return { sql: `${a} IS NOT NULL`, params: [] };
  const r = resolveDateOperand(ctx.operand, ctx.now);
  if (!r) return null;
  const range = "start" in r ? r : { start: startOfDay(r.at), end: addDays(startOfDay(r.at), 1) };
  const s = range.start.toISOString();
  const e = range.end.toISOString();
  switch (ctx.operator) {
    case "is":
      return { sql: `(${a} >= ? AND ${a} < ?)`, params: [s, e] };
    case "is_before":
      return { sql: `${a} < ?`, params: [s] };
    case "is_after":
      return { sql: `${a} >= ?`, params: [e] };
    case "is_on_or_before":
      return { sql: `${a} < ?`, params: [e] };
    case "is_on_or_after":
      return { sql: `${a} >= ?`, params: [s] };
    case "is_within":
      return { sql: `(${a} >= ? AND ${a} < ?)`, params: [s, e] };
    default:
      return null;
  }
}

export function dateMatches(value: string | null, ctx: EvalCtx): boolean {
  if (ctx.operator === "is_empty") return !value;
  if (ctx.operator === "is_not_empty") return !!value;
  if (!value) return false;
  const r = resolveDateOperand(ctx.operand, ctx.now);
  if (!r) return true;
  const range = "start" in r ? r : { start: startOfDay(r.at), end: addDays(startOfDay(r.at), 1) };
  const v = new Date(value).getTime();
  const s = range.start.getTime();
  const e = range.end.getTime();
  switch (ctx.operator) {
    case "is":
      return v >= s && v < e;
    case "is_before":
      return v < s;
    case "is_after":
      return v >= e;
    case "is_on_or_before":
      return v < e;
    case "is_on_or_after":
      return v >= s;
    case "is_within":
      return v >= s && v < e;
    default:
      return true;
  }
}

export const resolveMe = (operand: any, userId?: string | null) =>
  operand === "@me" ? (userId ?? "") : operand;
