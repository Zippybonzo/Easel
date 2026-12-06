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

export type DateEnv = { timezone?: string | null; weekStart?: 0 | 1 };

const ALL_DAY_SUFFIX = "T00:00:00.000Z";

const formatters = new Map<string, Intl.DateTimeFormat | null>();

function zoneFormatter(tz: string): Intl.DateTimeFormat | null {
  const cached = formatters.get(tz);
  if (cached !== undefined) return cached;
  let fmt: Intl.DateTimeFormat | null = null;
  try {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
  } catch {
    fmt = null;
  }
  formatters.set(tz, fmt);
  return fmt;
}

function zoneOffsetMs(instant: number, tz: string): number {
  const fmt = zoneFormatter(tz);
  if (!fmt) return 0;
  const parts = fmt.formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour") % 24,
    get("minute"),
    get("second"),
  );
  return asUtc - Math.floor(instant / 1000) * 1000;
}

export function zonedMidnight(y: number, m: number, d: number, tz?: string | null): Date {
  const guess = Date.UTC(y, m, d);
  if (!tz || tz === "UTC" || !zoneFormatter(tz)) return new Date(guess);
  const first = guess - zoneOffsetMs(guess, tz);
  return new Date(guess - zoneOffsetMs(first, tz));
}

export function zonedYmd(instant: Date, tz?: string | null): { y: number; m: number; d: number } {
  if (!tz || tz === "UTC" || !zoneFormatter(tz))
    return { y: instant.getUTCFullYear(), m: instant.getUTCMonth(), d: instant.getUTCDate() };
  const local = new Date(instant.getTime() + zoneOffsetMs(instant.getTime(), tz));
  return { y: local.getUTCFullYear(), m: local.getUTCMonth(), d: local.getUTCDate() };
}

export function calendarDayNumber(
  iso: string,
  tz?: string | null,
  allDayAware = true,
): number | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const allDay = allDayAware && iso.endsWith(ALL_DAY_SUFFIX);
  const { y, m, d } = zonedYmd(at, allDay ? "UTC" : tz);
  return Math.round(Date.UTC(y, m, d) / 86400000);
}

export function calendarDaysFromToday(iso: string, now: Date, tz?: string | null): number | null {
  const day = calendarDayNumber(iso, tz);
  if (day === null) return null;
  const { y, m, d } = zonedYmd(now, tz);
  return day - Math.round(Date.UTC(y, m, d) / 86400000);
}

export type DateRange = { start: Date; end: Date };

export function resolveDateOperand(
  operand: any,
  now: Date,
  env: DateEnv = {},
): (DateRange & { allDay: DateRange }) | { at: Date; range: DateRange; allDay: DateRange } | null {
  const tz = env.timezone ?? undefined;
  const spec: RelativeDate =
    typeof operand === "string"
      ? { kind: "exact", value: operand }
      : operand && typeof operand === "object" && "kind" in operand
        ? operand
        : ({ kind: "exact", value: String(operand ?? "") } as RelativeDate);
  const { y, m, d } = zonedYmd(now, tz);
  const day = (n: number) => zonedMidnight(y, m, d + n, tz);
  const month = (n: number, dayOfMonth = d) => zonedMidnight(y, m + n, dayOfMonth, tz);
  const utcDay = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm, dd));
  const wrap = (start: Date, end: Date) => {
    const us = ymdOf(start, tz);
    const ue = ymdOf(end, tz);
    return {
      start,
      end,
      allDay: { start: utcDay(us.y, us.m, us.d), end: utcDay(ue.y, ue.m, ue.d) },
    };
  };
  switch (spec.kind) {
    case "exact": {
      const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(spec.value);
      if (dateOnly) {
        const yy = Number(dateOnly[1]);
        const mm = Number(dateOnly[2]) - 1;
        const dd = Number(dateOnly[3]);
        const range = wrap(zonedMidnight(yy, mm, dd, tz), zonedMidnight(yy, mm, dd + 1, tz));
        return { at: range.start, range, allDay: range.allDay };
      }
      const at = new Date(spec.value);
      if (Number.isNaN(at.getTime())) return null;
      const p = zonedYmd(at, tz);
      const range = wrap(zonedMidnight(p.y, p.m, p.d, tz), zonedMidnight(p.y, p.m, p.d + 1, tz));
      return { at, range, allDay: range.allDay };
    }
    case "today":
      return wrap(day(0), day(1));
    case "tomorrow":
      return wrap(day(1), day(2));
    case "yesterday":
      return wrap(day(-1), day(0));
    case "one_week_ago":
      return wrap(day(-7), day(-6));
    case "one_week_from_now":
      return wrap(day(7), day(8));
    case "one_month_ago":
      return wrap(month(-1), zonedMidnight(y, m - 1, d + 1, tz));
    case "one_month_from_now":
      return wrap(month(1), zonedMidnight(y, m + 1, d + 1, tz));
    case "past_week":
      return wrap(day(-7), day(1));
    case "past_month":
      return wrap(month(-1), day(1));
    case "past_year":
      return wrap(month(-12), day(1));
    case "next_week":
      return wrap(day(0), day(8));
    case "next_month":
      return wrap(day(0), zonedMidnight(y, m + 1, d + 1, tz));
    case "next_year":
      return wrap(day(0), zonedMidnight(y, m + 12, d + 1, tz));
    case "this_week": {
      const dow = new Date(Date.UTC(y, m, d)).getUTCDay();
      const back = (dow - (env.weekStart ?? 1) + 7) % 7;
      return wrap(day(-back), day(-back + 7));
    }
    case "this_month":
      return wrap(zonedMidnight(y, m, 1, tz), zonedMidnight(y, m + 1, 1, tz));
    case "this_year":
      return wrap(zonedMidnight(y, 0, 1, tz), zonedMidnight(y + 1, 0, 1, tz));
    default:
      return null;
  }
}

function ymdOf(instant: Date, tz?: string | null) {
  return zonedYmd(instant, tz);
}

type Bounds = { lo: string; hi: string; ulo: string; uhi: string };

function boundsOf(ctx: { operand: any; now: Date; timezone?: string | null; weekStart?: 0 | 1 }) {
  const r = resolveDateOperand(ctx.operand, ctx.now, ctx);
  if (!r) return null;
  const range = "range" in r ? r.range : r;
  return {
    lo: range.start.toISOString(),
    hi: range.end.toISOString(),
    ulo: r.allDay.start.toISOString(),
    uhi: r.allDay.end.toISOString(),
  } satisfies Bounds;
}

function dateComparison(operator: FilterOperator, b: Bounds) {
  switch (operator) {
    case "is":
    case "is_within":
      return { kind: "range" as const, lo: b.lo, hi: b.hi, ulo: b.ulo, uhi: b.uhi };
    case "is_before":
      return { kind: "lt" as const, local: b.lo, utc: b.ulo };
    case "is_after":
      return { kind: "gte" as const, local: b.hi, utc: b.uhi };
    case "is_on_or_before":
      return { kind: "lt" as const, local: b.hi, utc: b.uhi };
    case "is_on_or_after":
      return { kind: "gte" as const, local: b.lo, utc: b.ulo };
    default:
      return null;
  }
}

export function dateFrag(ctx: CompileCtx, col = "value_date"): SqlFragment | null {
  const a = `${ctx.alias}.${col}`;
  if (ctx.operator === "is_empty") return { sql: `${a} IS NULL`, params: [] };
  if (ctx.operator === "is_not_empty") return { sql: `${a} IS NOT NULL`, params: [] };
  const b = boundsOf(ctx);
  if (!b) return null;
  const cmp = dateComparison(ctx.operator, b);
  if (!cmp) return null;
  const same = b.lo === b.ulo && b.hi === b.uhi;
  const allDay = `${a} LIKE '%${ALL_DAY_SUFFIX}'`;
  if (cmp.kind === "range") {
    if (same) return { sql: `(${a} >= ? AND ${a} < ?)`, params: [cmp.lo, cmp.hi] };
    return {
      sql: `((NOT ${allDay} AND ${a} >= ? AND ${a} < ?) OR (${allDay} AND ${a} >= ? AND ${a} < ?))`,
      params: [cmp.lo, cmp.hi, cmp.ulo, cmp.uhi],
    };
  }
  const op = cmp.kind === "lt" ? "<" : ">=";
  if (same) return { sql: `${a} ${op} ?`, params: [cmp.local] };
  return {
    sql: `((NOT ${allDay} AND ${a} ${op} ?) OR (${allDay} AND ${a} ${op} ?))`,
    params: [cmp.local, cmp.utc],
  };
}

export function dateMatches(value: string | null, ctx: EvalCtx): boolean {
  if (ctx.operator === "is_empty") return !value;
  if (ctx.operator === "is_not_empty") return !!value;
  if (!value) return false;
  const b = boundsOf(ctx);
  if (!b) return true;
  const cmp = dateComparison(ctx.operator, b);
  if (!cmp) return true;
  const allDay = value.endsWith(ALL_DAY_SUFFIX);
  const v = new Date(value).getTime();
  if (cmp.kind === "range") {
    const lo = new Date(allDay ? cmp.ulo : cmp.lo).getTime();
    const hi = new Date(allDay ? cmp.uhi : cmp.hi).getTime();
    return v >= lo && v < hi;
  }
  const bound = new Date(allDay ? cmp.utc : cmp.local).getTime();
  return cmp.kind === "lt" ? v < bound : v >= bound;
}

export const resolveMe = (operand: any, userId?: string | null) =>
  operand === "@me" ? (userId ?? "") : operand;
