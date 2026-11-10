import type { ConditionGroup, ValueCondition } from "./automations";

export type Scope = Record<string, unknown>;

const TOKEN = /\{\{\s*([^{}]+?)\s*\}\}/g;
const MAX_OUTPUT = 100_000;

/** Follows `a.b.0.c` through objects and arrays; names may contain spaces. */
export function resolvePath(scope: Scope, path: string): unknown {
  const parts = path.split(".").map((p) => p.trim());
  let current: unknown = scope;
  for (const part of parts) {
    if (current === null || current === undefined) return undefined;
    if (part === "__proto__" || part === "constructor" || part === "prototype") return undefined;
    if (Array.isArray(current)) {
      if (part === "length") current = current.length;
      else if (part === "first") current = current[0];
      else if (part === "last") current = current[current.length - 1];
      else if (/^\d+$/.test(part)) current = current[Number(part)];
      // `records.Name` maps over a list, the way people expect from a list of records.
      else
        current = current.map((item) =>
          item && typeof item === "object" ? (item as Scope)[part] : undefined,
        );
      continue;
    }
    if (typeof current !== "object") return undefined;
    if (!Object.prototype.hasOwnProperty.call(current, part)) return undefined;
    current = (current as Scope)[part];
  }
  return current;
}

export function stringify(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(stringify).join(", ");
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

/** Replaces `{{path}}` tokens with text. Unknown tokens render as empty. */
export function renderTemplate(template: string, scope: Scope): string {
  const out = String(template ?? "").replace(TOKEN, (_, path: string) =>
    stringify(resolvePath(scope, path)),
  );
  return out.length > MAX_OUTPUT ? out.slice(0, MAX_OUTPUT) : out;
}

/**
 * A template that is exactly one token keeps the value's type (a list of records stays a
 * list, a number stays a number); anything else renders to text.
 */
export function resolveTemplate(template: string, scope: Scope): unknown {
  const single = /^\s*\{\{\s*([^{}]+?)\s*\}\}\s*$/.exec(String(template ?? ""));
  if (single) return resolvePath(scope, single[1]!);
  return renderTemplate(template, scope);
}

/** Lists the token paths a template uses, for the step inspector and validation. */
export function tokensIn(template: string): string[] {
  return [...String(template ?? "").matchAll(TOKEN)].map((m) => m[1]!.trim());
}

const isGroup = (c: ValueCondition | ConditionGroup): c is ConditionGroup =>
  !!c && typeof c === "object" && Array.isArray((c as ConditionGroup).conditions);

const asNumber = (v: unknown): number | null => {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
};

const isBlank = (v: unknown) =>
  v === null || v === undefined || v === "" || v === false || (Array.isArray(v) && v.length === 0);

export const CONDITION_OPERATORS: { id: string; label: string; needsRight: boolean }[] = [
  { id: "is", label: "is", needsRight: true },
  { id: "is_not", label: "is not", needsRight: true },
  { id: "contains", label: "contains", needsRight: true },
  { id: "not_contains", label: "does not contain", needsRight: true },
  { id: "gt", label: ">", needsRight: true },
  { id: "gte", label: "≥", needsRight: true },
  { id: "lt", label: "<", needsRight: true },
  { id: "lte", label: "≤", needsRight: true },
  { id: "is_empty", label: "is empty", needsRight: false },
  { id: "is_not_empty", label: "is not empty", needsRight: false },
];

export function evaluateCondition(c: ValueCondition, scope: Scope): boolean {
  const left = resolveTemplate(c.left, scope);
  const right = c.right === undefined ? undefined : resolveTemplate(c.right, scope);
  const lt = stringify(left).toLowerCase();
  const rt = stringify(right).toLowerCase();
  switch (c.operator) {
    case "is_empty":
      return isBlank(left);
    case "is_not_empty":
      return !isBlank(left);
    case "is": {
      const ln = asNumber(left);
      const rn = asNumber(right);
      return ln !== null && rn !== null ? ln === rn : lt === rt;
    }
    case "is_not": {
      const ln = asNumber(left);
      const rn = asNumber(right);
      return ln !== null && rn !== null ? ln !== rn : lt !== rt;
    }
    case "contains":
      return Array.isArray(left)
        ? left.some((v) => stringify(v).toLowerCase() === rt)
        : lt.includes(rt);
    case "not_contains":
      return Array.isArray(left)
        ? !left.some((v) => stringify(v).toLowerCase() === rt)
        : !lt.includes(rt);
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const ln = asNumber(left);
      const rn = asNumber(right);
      if (ln !== null && rn !== null)
        return c.operator === "gt"
          ? ln > rn
          : c.operator === "gte"
            ? ln >= rn
            : c.operator === "lt"
              ? ln < rn
              : ln <= rn;
      // Dates and other text compare lexically, which is right for ISO dates.
      if (!lt || !rt) return false;
      return c.operator === "gt"
        ? lt > rt
        : c.operator === "gte"
          ? lt >= rt
          : c.operator === "lt"
            ? lt < rt
            : lt <= rt;
    }
    default:
      return false;
  }
}

export function evaluateConditions(
  group: ConditionGroup | null | undefined,
  scope: Scope,
  depth = 0,
): boolean {
  if (!group || !group.conditions?.length || depth > 4) return true;
  const results = group.conditions.map((c) =>
    isGroup(c) ? evaluateConditions(c, scope, depth + 1) : evaluateCondition(c, scope),
  );
  return group.op === "or" ? results.some(Boolean) : results.every(Boolean);
}
