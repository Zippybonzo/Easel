import { aggregateRows } from "@/database/aggregate";
import { compileFilter, filterReferencedProperties } from "@/database/filters";
import { bucketKeys } from "@/database/groups";
import type { ChartOptions, FilterGroup, PropertyDTO } from "@/database/types";
import { chartPalette, colorSchemes } from "@/lib/colors";
import type { SessionUser } from "../../auth/session";
import { propertyMap } from "./database";
import { lookupContext } from "./lookup";
import { queryRows } from "./rows";

export type ChartSeries = {
  key: string;
  label: string;
  color: string;
  points: { x: string; y: number }[];
};

export type ChartResult = {
  series: ChartSeries[];
  categories: string[];
  /** Palette colour per category, index-aligned with `categories`. */
  categoryColors: string[];
  /** The aggregation measured across every matching row, not a sum of buckets. */
  total: number;
  previousTotal?: number | null;
};

export async function aggregateForChart(input: {
  databaseId: string;
  filter?: FilterGroup | null;
  options: ChartOptions;
  viewer: SessionUser | null;
}): Promise<ChartResult> {
  const props = await propertyMap(input.databaseId);
  const { options } = input;
  const xProp = props.get(options.xAxis.propertyId);
  const yProp = options.yAxis.propertyId ? props.get(options.yAxis.propertyId) : undefined;
  const groupProp = options.groupBy?.propertyId ? props.get(options.groupBy.propertyId) : undefined;

  const result = await queryRows({
    databaseId: input.databaseId,
    filter: input.filter ?? null,
    limit: 10000,
    includeAggregations: false,
    userId: input.viewer?.id ?? null,
    viewer: input.viewer,
    properties: props,
  });

  const lookup = await lookupContext(
    new Map(result.rows.map((r) => [r.id, r.values])),
    props,
    input.viewer,
  );

  const buckets = new Map<string, Map<string, typeof result.rows>>();
  const categoryLabels = new Map<string, { label: string; color?: string }>();
  const seriesLabels = new Map<string, { label: string; color?: string }>();

  for (const row of result.rows) {
    const xKeys = xProp
      ? bucketKeys(
          row.values[xProp.id],
          xProp,
          {
            propertyId: xProp.id,
            bucket: options.xAxis.bucket,
            rangeSize: options.xAxis.rangeSize,
          },
          lookup,
        )
      : [{ key: "all", label: "All" }];

    const gKeys = groupProp
      ? bucketKeys(row.values[groupProp.id], groupProp, { propertyId: groupProp.id }, lookup)
      : [{ key: "__all", label: "Total" }];

    for (const x of xKeys) {
      categoryLabels.set(x.key, { label: x.label || "Empty", color: x.color });
      const byCategory = buckets.get(x.key) ?? new Map();
      for (const g of gKeys) {
        seriesLabels.set(g.key, { label: g.label || "Empty", color: g.color });
        const bucket = byCategory.get(g.key);
        if (bucket) bucket.push(row);
        else byCategory.set(g.key, [row]);
      }
      buckets.set(x.key, byCategory);
    }
  }

  let categories = [...categoryLabels.keys()];
  const palette = colorSchemes[options.colorScheme ?? "default"] ?? chartPalette;

  const seriesKeys = [...seriesLabels.keys()];
  const usedSeriesColors = new Set<string>();
  const series: ChartSeries[] = seriesKeys.map((key, i) => ({
    key,
    label: seriesLabels.get(key)!.label,
    color: distinctColor(seriesLabels.get(key)!.color, palette, i, usedSeriesColors),
    points: [],
  }));

  const measure = (rows: typeof result.rows): number => {
    const agg = options.yAxis.aggregation ?? "count_all";
    if (agg === "count_all" || !yProp) return rows.length;
    const value = aggregateRows(rows, yProp, agg, lookup);
    return typeof value === "number" ? value : Number(value ?? 0);
  };

  const totals = new Map<string, number>();
  for (const category of categories) {
    const byCategory = buckets.get(category) ?? new Map();
    let categoryTotal = 0;
    for (const s of series) {
      const rows = byCategory.get(s.key) ?? [];
      const y = measure(rows);
      categoryTotal += y;
      s.points.push({ x: category, y });
    }
    totals.set(category, categoryTotal);
  }

  if (options.xAxis.sortBy === "yAxis")
    categories = categories.sort((a, b) =>
      options.xAxis.direction === "desc"
        ? (totals.get(b) ?? 0) - (totals.get(a) ?? 0)
        : (totals.get(a) ?? 0) - (totals.get(b) ?? 0),
    );
  else categories = sortCategories(categories, xProp, options.xAxis.direction === "desc");

  if (options.xAxis.limit && categories.length > options.xAxis.limit)
    categories = categories.slice(0, options.xAxis.limit);

  for (const s of series) {
    const byX = new Map(s.points.map((p) => [p.x, p.y]));
    s.points = categories.map((c) => ({ x: c, y: byX.get(c) ?? 0 }));
    if (options.xAxis.cumulative) {
      let running = 0;
      s.points = s.points.map((p) => {
        running += p.y;
        return { x: p.x, y: running };
      });
    }
    s.points = s.points.map((p) => ({ ...p, x: categoryLabels.get(p.x)?.label ?? p.x }));
  }

  const usedCategoryColors = new Set<string>();
  const categoryColors = categories.map((c, i) =>
    distinctColor(categoryLabels.get(c)?.color, palette, i, usedCategoryColors),
  );

  return {
    series,
    categories: categories.map((c) => categoryLabels.get(c)?.label ?? c),
    categoryColors,
    total: measure(result.rows),
  };
}

export function sortCategories(
  keys: string[],
  prop: PropertyDTO | undefined,
  descending: boolean,
): string[] {
  const optionRank =
    prop && ["select", "status", "multi_select"].includes(prop.type)
      ? new Map((prop.options ?? []).map((o, i) => [o.id, i]))
      : null;
  const numeric = prop?.type === "number";
  const compare = (a: string, b: string): number => {
    if (a === b) return 0;
    if (a === "") return 1;
    if (b === "") return -1;
    if (optionRank) {
      const ra = optionRank.get(a) ?? Number.MAX_SAFE_INTEGER;
      const rb = optionRank.get(b) ?? Number.MAX_SAFE_INTEGER;
      return ra - rb;
    }
    if (numeric) return Number(a) - Number(b);
    return a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });
  };
  const sorted = [...keys].sort(compare);
  if (!descending) return sorted;
  const empty = sorted.filter((k) => k === "");
  return [...sorted.filter((k) => k !== "").reverse(), ...empty];
}

/**
 * Buckets often share a named colour (two "green" statuses, say), which would draw
 * indistinguishable slices or bars — fall back to the palette for the duplicates.
 */
function distinctColor(
  color: string | undefined,
  palette: string[],
  index: number,
  used: Set<string>,
): string {
  const named = colorFor(color, palette, index);
  const chosen = used.has(named) ? palette[index % palette.length]! : named;
  used.add(chosen);
  return chosen;
}

function colorFor(color: string | undefined, palette: string[], index: number): string {
  const named: Record<string, string> = {
    gray: "#787774",
    brown: "#9f6b53",
    orange: "#d9730d",
    yellow: "#cb912f",
    green: "#448361",
    blue: "#337ea9",
    purple: "#9065b0",
    pink: "#c14c8a",
    red: "#d44c47",
    default: palette[index % palette.length]!,
  };
  return color && named[color] ? named[color]! : palette[index % palette.length]!;
}

export { compileFilter, filterReferencedProperties };
export type { PropertyDTO };
