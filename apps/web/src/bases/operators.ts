import type { BaseField, FieldType } from "./types";

export type OperatorKind =
  | "text"
  | "number"
  | "checkbox"
  | "select"
  | "multi"
  | "date"
  | "files"
  | "user1";

export const OPERATOR_LABELS: Record<string, string> = {
  contains: "contains",
  not_contains: "does not contain",
  is: "is",
  is_not: "is not",
  starts_with: "starts with",
  ends_with: "ends with",
  is_empty: "is empty",
  is_not_empty: "is not empty",
  eq: "=",
  neq: "≠",
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
  checked: "is checked",
  unchecked: "is not checked",
  is_any_of: "is any of",
  is_none_of: "is none of",
  has_any_of: "has any of",
  has_all_of: "has all of",
  has_none_of: "has none of",
  is_before: "is before",
  is_after: "is after",
  is_on_or_before: "is on or before",
  is_on_or_after: "is on or after",
  is_within: "is within",
};

const BY_KIND: Record<OperatorKind, string[]> = {
  text: [
    "contains",
    "not_contains",
    "is",
    "is_not",
    "starts_with",
    "ends_with",
    "is_empty",
    "is_not_empty",
  ],
  number: ["eq", "neq", "gt", "gte", "lt", "lte", "is_empty", "is_not_empty"],
  checkbox: ["checked", "unchecked"],
  select: ["is", "is_not", "is_any_of", "is_none_of", "is_empty", "is_not_empty"],
  multi: ["has_any_of", "has_all_of", "has_none_of", "is_empty", "is_not_empty"],
  date: [
    "is",
    "is_before",
    "is_after",
    "is_on_or_before",
    "is_on_or_after",
    "is_within",
    "is_empty",
    "is_not_empty",
  ],
  files: ["is_empty", "is_not_empty"],
  user1: ["is_any_of", "is_none_of", "is_empty", "is_not_empty"],
};

export function operatorKind(field: BaseField): OperatorKind | null {
  const type: FieldType = field.type;
  switch (type) {
    case "text":
    case "long_text":
    case "email":
    case "url":
    case "phone":
    case "lookup":
    case "link":
      return "text";
    case "number":
    case "currency":
    case "percent":
    case "rating":
    case "autonumber":
    case "count":
      return "number";
    case "rollup":
      return field.config.fn === "concat" ? "text" : "number";
    case "checkbox":
      return "checkbox";
    case "single_select":
      return "select";
    case "multi_select":
    case "user":
      return "multi";
    case "date":
    case "created_time":
    case "modified_time":
      return "date";
    case "attachment":
      return "files";
    case "created_by":
    case "modified_by":
      return "user1";
    case "formula":
      // A formula filters like whatever its expression produces.
      return field.config.expression ? (field.config.resultKind ?? "text") : null;
    default:
      return null;
  }
}

export function operatorsFor(field: BaseField): string[] {
  const kind = operatorKind(field);
  return kind ? BY_KIND[kind] : [];
}

export const NO_VALUE_OPERATORS = new Set(["is_empty", "is_not_empty", "checked", "unchecked"]);

export type DateMode =
  | "today"
  | "tomorrow"
  | "yesterday"
  | "exact"
  | "days_ago"
  | "days_from_now"
  | "past_week"
  | "past_month"
  | "past_year"
  | "next_week"
  | "next_month"
  | "next_year"
  | "this_week"
  | "this_month";

export type DateValue = { mode: DateMode; date?: string; days?: number };

const DAY = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The inclusive day range ("YYYY-MM-DD") a date filter value refers to, in UTC days. */
export function resolveDateRange(
  raw: unknown,
  now = new Date(),
): { start: string; end: string } | null {
  const value: DateValue | null =
    typeof raw === "string"
      ? { mode: "exact", date: raw }
      : raw && typeof raw === "object"
        ? (raw as DateValue)
        : null;
  if (!value) return null;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const day = (offset: number) => isoDay(today + offset * DAY);
  const n = Math.max(0, Math.min(36500, Math.round(Number(value.days ?? 0)) || 0));
  switch (value.mode) {
    case "today":
      return { start: day(0), end: day(0) };
    case "tomorrow":
      return { start: day(1), end: day(1) };
    case "yesterday":
      return { start: day(-1), end: day(-1) };
    case "days_ago":
      return { start: day(-n), end: day(-n) };
    case "days_from_now":
      return { start: day(n), end: day(n) };
    case "past_week":
      return { start: day(-7), end: day(0) };
    case "past_month":
      return { start: day(-30), end: day(0) };
    case "past_year":
      return { start: day(-365), end: day(0) };
    case "next_week":
      return { start: day(0), end: day(7) };
    case "next_month":
      return { start: day(0), end: day(30) };
    case "next_year":
      return { start: day(0), end: day(365) };
    case "this_week": {
      const dow = (new Date(today).getUTCDay() + 6) % 7;
      return { start: day(-dow), end: day(6 - dow) };
    }
    case "this_month": {
      const d = new Date(today);
      const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
      const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0);
      return { start: isoDay(start), end: isoDay(end) };
    }
    case "exact": {
      const s = typeof value.date === "string" ? value.date.slice(0, 10) : "";
      return /^\d{4}-\d{2}-\d{2}$/.test(s) ? { start: s, end: s } : null;
    }
    default:
      return null;
  }
}
