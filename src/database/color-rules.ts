import { activeFilter, evaluateFilter } from "./filters";
import type { ColorRule, PropertyDTO, RowDTO } from "./types";

export type RowColors = {
  /** The colour of the whole row, if a row rule matches. */
  row: string | null;
  /** Colours of single cells, by property id. */
  cells: Record<string, string> | null;
};

/** A rule with no conditions yet would colour everything, so it waits until it has one. */
export const ruleIsActive = (rule: ColorRule) => !!activeFilter(rule.filter)?.conditions.length;

export function rowColors(
  row: RowDTO,
  rules: readonly ColorRule[] | undefined,
  properties: Map<string, PropertyDTO>,
  now: Date = new Date(),
): RowColors | null {
  if (!rules?.length) return null;
  let whole: string | null = null;
  let cells: Record<string, string> | null = null;
  for (const rule of rules) {
    if (!ruleIsActive(rule)) continue;
    if (rule.propertyId ? cells?.[rule.propertyId] : whole) continue;
    if (!evaluateFilter(row, rule.filter, { properties, now })) continue;
    if (rule.propertyId) cells = { ...(cells ?? {}), [rule.propertyId]: rule.color };
    else whole = rule.color;
  }
  return whole || cells ? { row: whole, cells } : null;
}
