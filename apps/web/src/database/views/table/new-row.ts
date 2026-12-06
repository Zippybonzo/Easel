import { notionColors } from "@/lib/colors";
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

const OPTION_COLORS = notionColors.filter((c) => c !== "default");

/**
 * The colour a new select option gets: one the property's options use least (so a new
 * option never looks like an old one while a colour is free), counting from where the
 * usual cycle would be, so options made one after another still step through the palette.
 */
export function nextOptionColor(options: readonly { color?: string | null }[]): string {
  const uses = new Map<string, number>(OPTION_COLORS.map((c) => [c, 0]));
  for (const option of options) {
    const count = option.color ? uses.get(option.color) : undefined;
    if (count !== undefined) uses.set(option.color!, count + 1);
  }
  const start = options.length % OPTION_COLORS.length;
  let best = OPTION_COLORS[start]!;
  for (let i = 1; i < OPTION_COLORS.length; i++) {
    const color = OPTION_COLORS[(start + i) % OPTION_COLORS.length]!;
    if (uses.get(color)! < uses.get(best)!) best = color;
  }
  return best;
}
