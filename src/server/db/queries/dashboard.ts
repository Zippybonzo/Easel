import type { ChartOptions, DashboardNumber, FilterGroup } from "@/database/types";
import type { WidgetQuery } from "@/database/views/dashboard/config";
import type { SessionUser } from "../../auth/session";
import { type ChartResult, aggregateForChart } from "./aggregate";
import { queryRows } from "./rows";

export type NumberMeasure = { value: unknown; rows: number };
export type NumberResult = NumberMeasure & { base: NumberMeasure | null };

export type WidgetResult =
  | { kind: "chart"; chart: ChartResult }
  | { kind: "number"; number: NumberResult };

type Context = { viewer: SessionUser | null; timezone?: string; weekStart?: 0 | 1 };

/**
 * A number widget's figure over every row that matches its filter, computed in SQL
 * where the aggregation allows it. `base` is the same measure without the filter, for
 * "percentage of total".
 */
export async function computeNumber(
  sourceId: string,
  filter: FilterGroup | null,
  number: DashboardNumber,
  context: Context,
): Promise<NumberResult> {
  const { aggregation, propertyId, compare } = number;
  const aggregations =
    aggregation !== "count_all" && propertyId ? { [propertyId]: aggregation } : undefined;
  const measure = async (where: FilterGroup | null): Promise<NumberMeasure> => {
    const result = await queryRows({
      databaseId: sourceId,
      filter: where,
      limit: 1,
      includeAggregations: !!aggregations,
      aggregations,
      userId: context.viewer?.id ?? null,
      viewer: context.viewer,
      timezone: context.timezone,
      weekStart: context.weekStart,
    });
    if (aggregation === "count_all") return { value: result.total, rows: result.total };
    return {
      value: propertyId && aggregations ? (result.aggregations?.[propertyId] ?? null) : null,
      rows: result.total,
    };
  };
  const own = await measure(filter);
  const base = compare === "total" ? (filter ? await measure(null) : own) : null;
  return { ...own, base };
}

export async function computeWidget(query: WidgetQuery, context: Context): Promise<WidgetResult> {
  const filter = query.filter ?? null;
  if (query.kind === "chart")
    return {
      kind: "chart",
      chart: await aggregateForChart({
        databaseId: query.sourceId,
        filter,
        options: { chartType: "bar", ...query.chart } as ChartOptions,
        viewer: context.viewer,
      }),
    };
  return {
    kind: "number",
    number: await computeNumber(query.sourceId, filter, query.number, context),
  };
}
