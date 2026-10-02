import { formatAggregation } from "../../aggregate";
import { filterOperatorLabels, unaryOperators } from "../../properties/registry.types";
import {
  type AggregationId,
  type FilterCondition,
  type FilterGroup,
  type PropertyDTO,
  isGroup,
} from "../../types";

const COUNTS = new Set<AggregationId>([
  "count_all",
  "count_values",
  "count_unique_values",
  "count_empty",
  "count_not_empty",
  "checked",
  "unchecked",
]);

/** A number widget's headline figure: grouped thousands, compact past six digits. */
export function formatFigure(
  aggregation: AggregationId,
  value: unknown,
  property?: PropertyDTO,
): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "number" && (COUNTS.has(aggregation) || !property)) {
    if (Math.abs(value) >= 1_000_000)
      return value.toLocaleString("en-GB", { notation: "compact", maximumFractionDigits: 1 });
    return value.toLocaleString("en-GB", { maximumFractionDigits: 2 });
  }
  const formatted = formatAggregation(aggregation, value, property);
  if (formatted) return formatted;
  return "—";
}

/** The share a number is of its unfiltered total, or null when there is nothing to compare. */
export function shareOf(value: unknown, base: unknown): number | null {
  if (typeof value !== "number" || typeof base !== "number" || !Number.isFinite(base) || !base)
    return null;
  return value / base;
}

function describeOperand(property: PropertyDTO, value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (["select", "status", "multi_select"].includes(property.type))
    return property.options?.find((o) => o.id === value)?.name ?? "an option";
  if (property.type === "checkbox")
    return value === true || value === "true" ? "checked" : "unchecked";
  if (value === "@me") return "me";
  if (typeof value === "object" && value && "kind" in value)
    return String((value as { kind: string }).kind).replace(/_/g, " ");
  return String(value);
}

function describeCondition(condition: FilterCondition, properties: PropertyDTO[]): string | null {
  const property = properties.find((p) => p.id === condition.property);
  if (!property) return null;
  const operator =
    (filterOperatorLabels as Record<string, string>)[condition.operator] ?? condition.operator;
  const unary = (unaryOperators as string[]).includes(condition.operator);
  const operand = unary ? "" : describeOperand(property, condition.value);
  return [property.name, operator.toLowerCase(), operand].filter(Boolean).join(" ");
}

/** "Status is Done", or "3 filters" when one line can't say it. */
export function describeFilter(
  filter: FilterGroup | null | undefined,
  properties: PropertyDTO[],
): string | null {
  const conditions = filter?.conditions ?? [];
  if (!conditions.length) return null;
  const only = conditions[0]!;
  if (conditions.length === 1 && !isGroup(only)) return describeCondition(only, properties);
  const count = (group: FilterGroup): number =>
    group.conditions.reduce((n, c) => n + (isGroup(c) ? count(c) : 1), 0);
  const total = count(filter!);
  return total ? `${total} ${total === 1 ? "filter" : "filters"}` : null;
}
