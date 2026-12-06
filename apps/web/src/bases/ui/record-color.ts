import { evaluateFilter } from "../filter-eval";
import type { BaseField, RecordDTO, ViewConfig } from "../types";

/**
 * The colour a view gives a record: its option's colour when the view colours by a select
 * field, else the first colour rule it matches. Every layout reads it the same way, so a
 * record is the same colour as a grid row, a card and a calendar entry.
 */
export function recordColor(
  config: Pick<ViewConfig, "colorBySelect" | "colorRules">,
  fields: Map<string, BaseField>,
  record: Pick<RecordDTO, "cells">,
): string | null {
  if (config.colorBySelect) {
    const field = fields.get(config.colorBySelect);
    const option = field?.config.options?.find((o) => o.id === record.cells[field.id]);
    return option?.color ?? null;
  }
  // A rule with no conditions yet colours nothing, rather than the whole table.
  for (const rule of config.colorRules ?? [])
    if (rule.filter.conditions.length && evaluateFilter(rule.filter, record.cells, fields))
      return rule.color;
  return null;
}
