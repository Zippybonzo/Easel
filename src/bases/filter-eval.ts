import { NO_VALUE_OPERATORS, operatorKind, resolveDateRange } from "./operators";
import type { BaseField, FilterCondition, FilterGroup } from "./types";
import { valueToText } from "./values";

export const isGroup = (c: FilterCondition | FilterGroup): c is FilterGroup =>
  !!c && typeof c === "object" && "conditions" in c && Array.isArray((c as FilterGroup).conditions);

const asList = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(String) : v === null || v === undefined || v === "" ? [] : [String(v)];

const empty = (v: unknown) =>
  v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

/** Whether a condition is complete enough to apply; incomplete ones are ignored, as in SQL. */
export function conditionActive(field: BaseField | undefined, c: FilterCondition): boolean {
  if (!field || !operatorKind(field)) return false;
  if (NO_VALUE_OPERATORS.has(c.operator)) return true;
  const v = c.value;
  if (v === undefined || v === null || v === "") return false;
  if (Array.isArray(v) && v.length === 0) return false;
  return true;
}

function evalCondition(
  field: BaseField,
  c: FilterCondition,
  value: unknown,
  ctx: { me?: string | null; now?: Date },
): boolean {
  const kind = operatorKind(field)!;
  const op = c.operator;
  if (op === "is_empty") return kind === "checkbox" ? !value : empty(value);
  if (op === "is_not_empty") return kind === "checkbox" ? !!value : !empty(value);
  switch (kind) {
    case "text": {
      const text = (typeof value === "string" ? value : valueToText(field, value)).toLowerCase();
      const needle = String(c.value ?? "").toLowerCase();
      if (op === "contains") return text.includes(needle);
      if (op === "not_contains") return !text.includes(needle);
      if (op === "is") return text === needle;
      if (op === "is_not") return text !== needle;
      if (op === "starts_with") return text.startsWith(needle);
      if (op === "ends_with") return text.endsWith(needle);
      return true;
    }
    case "number": {
      const target = Number(c.value);
      if (value === null || value === undefined || value === "") return op === "neq";
      const n = Number(value);
      if (op === "eq") return n === target;
      if (op === "neq") return n !== target;
      if (op === "gt") return n > target;
      if (op === "gte") return n >= target;
      if (op === "lt") return n < target;
      if (op === "lte") return n <= target;
      return true;
    }
    case "checkbox":
      return op === "checked" ? !!value : !value;
    case "select": {
      const v = value === null || value === undefined ? null : String(value);
      const wanted = asList(c.value);
      if (op === "is") return v !== null && v === wanted[0];
      if (op === "is_not") return v !== wanted[0];
      if (op === "is_any_of") return v !== null && wanted.includes(v);
      if (op === "is_none_of") return v === null || !wanted.includes(v);
      return true;
    }
    case "multi": {
      const have = asList(value);
      const wanted = asList(c.value).map((w) => (w === "me" && ctx.me ? ctx.me : w));
      if (op === "has_any_of") return wanted.some((w) => have.includes(w));
      if (op === "has_all_of") return wanted.every((w) => have.includes(w));
      if (op === "has_none_of") return !wanted.some((w) => have.includes(w));
      return true;
    }
    case "user1": {
      const v = value === null || value === undefined ? null : String(value);
      const wanted = asList(c.value).map((w) => (w === "me" && ctx.me ? ctx.me : w));
      if (op === "is_any_of") return v !== null && wanted.includes(v);
      if (op === "is_none_of") return v === null || !wanted.includes(v);
      return true;
    }
    case "date": {
      const range = resolveDateRange(c.value, ctx.now);
      if (!range) return true;
      if (typeof value !== "string" || !value) return false;
      const day = value.slice(0, 10);
      if (op === "is") return day >= range.start && day <= range.end;
      if (op === "is_within") return day >= range.start && day <= range.end;
      if (op === "is_before") return day < range.start;
      if (op === "is_after") return day > range.end;
      if (op === "is_on_or_before") return day <= range.end;
      if (op === "is_on_or_after") return day >= range.start;
      return true;
    }
    case "files":
      return true;
  }
}

/**
 * Evaluates a filter tree against one record's cells with the same semantics as the SQL
 * compiler (src/server/bases/sql.ts); used for colour rules, automation transitions and
 * form conditions. Incomplete conditions and empty groups match everything.
 */
export function evaluateFilter(
  filter: FilterGroup | null | undefined,
  cells: Record<string, unknown>,
  fields: Map<string, BaseField>,
  ctx: { me?: string | null; now?: Date } = {},
  depth = 0,
): boolean {
  if (!filter || !Array.isArray(filter.conditions) || depth > 4) return true;
  const results: boolean[] = [];
  for (const c of filter.conditions) {
    if (isGroup(c)) {
      if (!c.conditions.length) continue;
      results.push(evaluateFilter(c, cells, fields, ctx, depth + 1));
      continue;
    }
    const field = fields.get(c.fieldId);
    if (!field || !conditionActive(field, c)) continue;
    results.push(evalCondition(field, c, cells[c.fieldId], ctx));
  }
  if (!results.length) return true;
  return filter.op === "or" ? results.some(Boolean) : results.every(Boolean);
}

/** Conditions that actually filter: one still waiting for its value is not counted. */
export function countConditions(filter: FilterGroup | null | undefined): number {
  if (!filter) return 0;
  let n = 0;
  for (const c of filter.conditions) {
    if (isGroup(c)) n += countConditions(c);
    else if (
      NO_VALUE_OPERATORS.has(c.operator) ||
      !(
        c.value === undefined ||
        c.value === null ||
        c.value === "" ||
        (Array.isArray(c.value) && !c.value.length)
      )
    )
      n++;
  }
  return n;
}
