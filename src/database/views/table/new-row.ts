import { plainToInline } from "@/lib/rich-text";
import { isPendingCondition } from "../../filters";
import type { FilterCondition, FilterGroup, PropertyDTO } from "../../types";
import { isGroup } from "../../types";

const TEXT_TYPES = new Set(["text", "url", "email", "phone"]);
const ARRAY_TYPES = new Set(["multi_select", "person", "relation"]);

/**
 * Values a row needs to stay in a filtered view, as Notion fills them in: a row added while
 * the view shows "Status is Doing" starts as Doing instead of vanishing the moment it is
 * created. Only rules a single value can satisfy are used (is, contains, equals, a ticked
 * checkbox), only from an "and" filter or a one-rule "or", and the title is left for the
 * person to type.
 */
export function valuesForFilter(
  filter: FilterGroup | null | undefined,
  properties: readonly PropertyDTO[],
  userId?: string | null,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!filter) return out;
  const byId = new Map(properties.map((p) => [p.id, p]));
  const visit = (node: FilterGroup) => {
    const rules = node.conditions.filter((c) => isGroup(c) || !isPendingCondition(c));
    if (node.op === "or" && rules.length !== 1) return;
    for (const rule of rules) {
      if (isGroup(rule)) visit(rule);
      else apply(rule);
    }
  };
  const apply = (rule: FilterCondition) => {
    const property = byId.get(rule.property);
    if (!property) return;
    const operand = rule.value === "@me" ? (userId ?? null) : rule.value;
    const { type } = property;
    if (type === "checkbox" && rule.operator === "is") {
      out[property.id] ??= operand === true || operand === "true" || operand === 1;
      return;
    }
    if (operand === null || operand === undefined || typeof operand === "object") return;
    const text = String(operand);
    if ((type === "select" || type === "status") && rule.operator === "is") {
      if (property.options?.some((o) => o.id === text)) out[property.id] ??= text;
      return;
    }
    if (ARRAY_TYPES.has(type) && (rule.operator === "contains" || rule.operator === "is")) {
      const current = (out[property.id] as string[] | undefined) ?? [];
      if (!current.includes(text)) out[property.id] = [...current, text];
      return;
    }
    if (type === "number" && rule.operator === "equals") {
      const number = Number(text);
      if (Number.isFinite(number)) out[property.id] ??= number;
      return;
    }
    if (TEXT_TYPES.has(type) && (rule.operator === "is" || rule.operator === "contains")) {
      if (!text.trim()) return;
      out[property.id] ??= type === "text" ? plainToInline(text) : text;
    }
  };
  visit(filter);
  return out;
}
