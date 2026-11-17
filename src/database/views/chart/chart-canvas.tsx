"use client";

import { compactNumber } from "@/lib/compact-number";
import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { ChartOptions } from "../../types";

export type ChartSeries = {
  key: string;
  label: string;
  color: string;
  points: { x: string; y: number }[];
};

export type ChartData = {
  series: ChartSeries[];
  categories: string[];
  categoryColors?: string[];
  total: number;
};

export type ChartDisplay = Pick<
  ChartOptions,
  "groupBy" | "orientation" | "showDataLabels" | "showLegend" | "gridLines" | "smoothLines"
> & { chartType: ChartOptions["chartType"] };

// Tick labels are the category names and values, so they take the readable secondary colour.
const axisTick = { fontSize: 12, fill: "var(--text-secondary)" } as const;
const axisLine = { stroke: "var(--border)" } as const;

/** Charts show measured values, so keep fractions but never trailing noise. */
export const formatValue = (value: number) =>
  Number.isFinite(value)
    ? value.toLocaleString("en-GB", { maximumFractionDigits: 2 })
    : String(value);

/** Shared so a slice's label and its tooltip never quote different percentages. */
export const formatPercent = (fraction: number) => {
  const percent = fraction * 100;
  return `${percent >= 10 ? Math.round(percent) : Number(percent.toFixed(1))}%`;
};

const formatTick = (value: number) =>
  Math.abs(value) >= 10000 ? compactNumber(value) : formatValue(value);

export const hasChartData = (data: ChartData | null | undefined): data is ChartData =>
  !!data && data.categories.length > 0;

/**
 * Draws a chart from aggregated data. Used by the chart view and by dashboard widgets,
 * which pass `compact` to drop axis titles and tighten the margins.
 */
export function ChartCanvas({
  data,
  options,
  height,
  measureLabel,
  xLabel,
  compact,
}: {
  data: ChartData;
  options: ChartDisplay;
  height: number;
  measureLabel: string;
  xLabel?: string;
  compact?: boolean;
}) {
  // What the chart shows, as its accessible name and the caption of the table behind it.
  const label =
    options.chartType === "donut"
      ? `${measureLabel}${xLabel ? ` by ${xLabel}` : ""}, donut chart`
      : `${measureLabel}${xLabel ? ` by ${xLabel}` : ""}, ${options.chartType === "line" ? "line" : "bar"} chart`;
  // Recharts wants one object per category, keyed by series id — labels can repeat
  // (two "Empty" buckets, say) so they are never safe to use as data keys.
  const rows = useMemo(
    () =>
      data.categories.map((category, i) => {
        const entry: Record<string, unknown> = { name: category, index: i };
        for (const series of data.series) entry[series.key] = series.points[i]?.y ?? 0;
        return entry;
      }),
    [data],
  );

  /** A donut has no second dimension: every slice is the whole category. */
  const donutSlices = useMemo(
    () =>
      // `fill` rather than `color`: recharts reads it for both the sector and the legend.
      data.categories.map((category, i) => ({
        name: category,
        value: data.series.reduce((sum, s) => sum + (s.points[i]?.y ?? 0), 0),
        fill: data.categoryColors?.[i] ?? data.series[0]?.color ?? "var(--accent)",
      })),
    [data],
  );

  const axisTitle = (value: string | undefined, vertical: boolean) =>
    value && !compact
      ? {
          value,
          position: vertical ? ("insideLeft" as const) : ("insideBottom" as const),
          angle: vertical ? -90 : 0,
          // Kept inside the axis band: a negative offset pushed the x title under the SVG's edge.
          offset: vertical ? 10 : 4,
          style: { fontSize: 12, fill: "var(--text-secondary)", textAnchor: "middle" as const },
        }
      : undefined;
  const donutTotal = donutSlices.reduce((sum, slice) => sum + slice.value, 0);
  const stacked = !!options.groupBy?.stacked && data.series.length > 1;
  // With no group to distinguish, bars take the colour of their category — but only
  // while there are few enough of them for a legend of categories to stay readable.
  const colorByCategory = data.series.length === 1 && data.categories.length <= 12;
  const categoryPayload = colorByCategory
    ? data.categories.map((category, i) => ({
        value: category,
        type: "rect" as const,
        id: category,
        color: data.categoryColors?.[i] ?? data.series[0]?.color,
      }))
    : undefined;
  const horizontal = options.orientation === "horizontal";
  const valueAxisWidth = compact ? 40 : 60;
  const margin = compact
    ? { top: 6, right: 8, bottom: 0, left: 0 }
    : { top: 8, right: 12, bottom: 0, left: 0 };
  const showXTitle = !!xLabel && !compact;
  // Counts and other whole-number measures get whole-number ticks (0, 1, 2, not 0.75, 1.5).
  const wholeNumbers = data.series.every((s) => s.points.every((p) => Number.isInteger(p.y)));

  return (
    <>
      <ResponsiveContainer width="100%" height={height}>
        {options.chartType === "line" ? (
          <LineChart data={rows} margin={margin} accessibilityLayer title={label}>
            {options.gridLines !== false ? (
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
            ) : null}
            <XAxis
              dataKey="name"
              tick={axisTick}
              axisLine={axisLine}
              tickLine={false}
              tickMargin={8}
              height={showXTitle ? 50 : 30}
              label={axisTitle(xLabel, false)}
            />
            <YAxis
              tick={axisTick}
              axisLine={false}
              tickLine={false}
              tickFormatter={formatTick}
              allowDecimals={!wholeNumbers}
              width={valueAxisWidth}
              label={axisTitle(measureLabel, true)}
            />
            <Tooltip
              content={<ChartTooltip measureLabel={measureLabel} />}
              cursor={{ stroke: "var(--border-strong)", strokeWidth: 1 }}
            />
            {options.showLegend !== false ? <Legend content={<ChartLegend />} /> : null}
            {data.series.map((series) => (
              <Line
                key={series.key}
                dataKey={series.key}
                name={series.label}
                stroke={series.color}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 3.5, strokeWidth: 2, stroke: "var(--bg-primary)" }}
                type={options.smoothLines ? "monotone" : "linear"}
              />
            ))}
          </LineChart>
        ) : options.chartType === "donut" ? (
          <PieChart margin={{ top: 8, right: 8, bottom: 0, left: 8 }} title={label}>
            <Tooltip
              content={<ChartTooltip measureLabel={measureLabel} total={donutTotal} slice />}
            />
            {options.showLegend !== false ? <Legend content={<ChartLegend />} /> : null}
            <Pie
              data={donutSlices}
              dataKey="value"
              nameKey="name"
              innerRadius="58%"
              outerRadius="82%"
              paddingAngle={donutSlices.filter((s) => s.value > 0).length > 1 ? 1.5 : 0}
              stroke="var(--bg-primary)"
              strokeWidth={1}
              labelLine={false}
              label={options.showDataLabels ? renderSliceLabel : false}
              isAnimationActive={false}
            >
              {donutSlices.map((slice, i) => (
                <Cell key={`${slice.name}-${i}`} fill={slice.fill} />
              ))}
            </Pie>
          </PieChart>
        ) : (
          <BarChart
            data={rows}
            layout={horizontal ? "vertical" : "horizontal"}
            margin={margin}
            barCategoryGap="28%"
            accessibilityLayer
            title={label}
          >
            {options.gridLines !== false ? (
              <CartesianGrid
                stroke="var(--border)"
                strokeDasharray="3 3"
                vertical={horizontal}
                horizontal={!horizontal}
              />
            ) : null}
            {horizontal
              ? [
                  <XAxis
                    key="axis1"
                    type="number"
                    tick={axisTick}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={formatTick}
                    allowDecimals={!wholeNumbers}
                    height={compact ? 28 : 44}
                    label={axisTitle(measureLabel, false)}
                  />,
                  <YAxis
                    key="axis2"
                    type="category"
                    dataKey="name"
                    width={compact ? 96 : 120}
                    tick={<CategoryTick side="left" room={(compact ? 96 : 120) - 8} />}
                    {...(colorByCategory ? { interval: 0 } : {})}
                    axisLine={axisLine}
                    tickLine={false}
                    tickMargin={8}
                  />,
                ]
              : [
                  <XAxis
                    key="axis3"
                    dataKey="name"
                    tick={<CategoryTick side="bottom" />}
                    // Coloured by category with no legend, so every bar keeps its name.
                    {...(colorByCategory ? { interval: 0 } : {})}
                    axisLine={axisLine}
                    tickLine={false}
                    tickMargin={8}
                    height={showXTitle ? 50 : 30}
                    label={axisTitle(xLabel, false)}
                  />,
                  <YAxis
                    key="axis4"
                    tick={axisTick}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={formatTick}
                    allowDecimals={!wholeNumbers}
                    width={valueAxisWidth}
                    label={axisTitle(measureLabel, true)}
                  />,
                ]}
            <Tooltip
              content={
                <ChartTooltip
                  measureLabel={measureLabel}
                  showTotal={stacked}
                  swatch={
                    colorByCategory
                      ? (index) => data.categoryColors?.[index] ?? data.series[0]?.color
                      : undefined
                  }
                />
              }
              cursor={{ fill: "var(--bg-hover)" }}
            />
            {options.showLegend !== false && !colorByCategory ? (
              <Legend content={<ChartLegend />} payload={categoryPayload} />
            ) : null}
            {data.series.map((series, i) => (
              <Bar
                key={series.key}
                dataKey={series.key}
                name={series.label}
                fill={series.color}
                stackId={options.groupBy?.stacked ? "stack" : undefined}
                radius={barRadius(options, i === data.series.length - 1)}
                maxBarSize={64}
              >
                {colorByCategory
                  ? rows.map((_, index) => (
                      <Cell key={index} fill={data.categoryColors?.[index] ?? series.color} />
                    ))
                  : null}
                {options.showDataLabels ? (
                  <LabelList
                    dataKey={series.key}
                    position={horizontal ? "right" : "top"}
                    fontSize={11}
                    fill="var(--text-secondary)"
                    formatter={(value: any) =>
                      typeof value === "number" && value !== 0 ? formatValue(value) : ""
                    }
                  />
                ) : null}
              </Bar>
            ))}
          </BarChart>
        )}
      </ResponsiveContainer>
      <ChartTable
        data={data}
        label={label}
        xLabel={xLabel}
        measureLabel={measureLabel}
        donut={options.chartType === "donut"}
      />
    </>
  );
}

/**
 * The numbers behind the chart as a table for screen readers, so nothing depends on seeing the
 * bars or telling their colours apart. Arrow keys on the focused chart also step through the
 * tooltips.
 */
function ChartTable({
  data,
  label,
  xLabel,
  measureLabel,
  donut,
}: {
  data: ChartData;
  label: string;
  xLabel?: string;
  measureLabel: string;
  donut?: boolean;
}) {
  const columns = donut || data.series.length === 1 ? null : data.series;
  return (
    <table className="sr-only">
      <caption>{label}</caption>
      <thead>
        <tr>
          <th scope="col">{xLabel || "Group"}</th>
          {columns ? (
            columns.map((s) => (
              <th key={s.key} scope="col">
                {s.label || "Empty"}
              </th>
            ))
          ) : (
            <th scope="col">{measureLabel}</th>
          )}
        </tr>
      </thead>
      <tbody>
        {data.categories.map((category, i) => (
          <tr key={`${category}-${i}`}>
            <th scope="row">{category || "Empty"}</th>
            {columns ? (
              columns.map((s) => <td key={s.key}>{formatValue(s.points[i]?.y ?? 0)}</td>)
            ) : (
              <td>{formatValue(data.series.reduce((sum, s) => sum + (s.points[i]?.y ?? 0), 0))}</td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * A category name under (or beside) its bar, shortened to the room it has so none are dropped,
 * with the full name on hover; the tooltip and the table behind the chart carry it too.
 */
function CategoryTick({
  x,
  y,
  payload,
  width,
  visibleTicksCount,
  side,
  room,
}: {
  x?: number;
  y?: number;
  payload?: { value?: unknown };
  width?: number;
  visibleTicksCount?: number;
  side: "bottom" | "left";
  room?: number;
}) {
  const name = String(payload?.value ?? "") || "Empty";
  const space = room ?? (width ?? 0) / Math.max(1, visibleTicksCount ?? 1) - 6;
  // About 6.6px per character at 12px Inter.
  const fits = Math.max(3, Math.floor(space / 6.6));
  const shown = name.length > fits ? `${name.slice(0, fits - 1).trimEnd()}…` : name;
  return (
    <text
      x={x}
      y={y}
      dy={side === "bottom" ? "0.71em" : "0.355em"}
      textAnchor={side === "bottom" ? "middle" : "end"}
      fontSize={12}
      fill="var(--text-secondary)"
    >
      <title>{name}</title>
      {shown}
    </text>
  );
}

/** Rounds only the outer end of a bar, so stacked segments stay flush. */
function barRadius(
  options: ChartDisplay,
  isTop: boolean,
): [number, number, number, number] | undefined {
  if (options.groupBy?.stacked && !isTop) return [0, 0, 0, 0];
  return options.orientation === "horizontal" ? [0, 3, 3, 0] : [3, 3, 0, 0];
}

const RADIAN = Math.PI / 180;

function renderSliceLabel({ cx, cy, midAngle, innerRadius, outerRadius, percent }: any) {
  if (!percent || percent < 0.05) return null;
  const radius = innerRadius + (outerRadius - innerRadius) / 2;
  return (
    <text
      x={cx + radius * Math.cos(-midAngle * RADIAN)}
      y={cy + radius * Math.sin(-midAngle * RADIAN)}
      fill="#ffffff"
      // A faint dark edge behind the white, so labels hold up on the light slices (yellow, orange).
      stroke="rgba(15, 15, 15, 0.28)"
      strokeWidth={2.5}
      strokeLinejoin="round"
      paintOrder="stroke"
      fontSize={11}
      fontWeight={500}
      textAnchor="middle"
      dominantBaseline="central"
    >
      {formatPercent(percent)}
    </text>
  );
}

function ChartLegend({ payload }: any) {
  if (!payload?.length) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 pt-3">
      {payload.map((entry: any, i: number) => (
        <span
          key={`${entry.value}-${i}`}
          className="flex min-w-0 items-center gap-1.5 text-[12px] leading-[16px]"
        >
          <span
            aria-hidden
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ background: entry.color ?? entry.payload?.fill }}
          />
          <span className="truncate text-[var(--text-secondary)]">{entry.value || "Empty"}</span>
        </span>
      ))}
    </div>
  );
}

function ChartTooltip({
  active,
  payload,
  label,
  measureLabel,
  total,
  slice,
  showTotal,
  swatch,
}: {
  active?: boolean;
  payload?: any[];
  label?: unknown;
  measureLabel: string;
  /** Bars coloured by category: the swatch matches the bar, not the series. */
  swatch?: (index: number) => string | undefined;
  /** Donut only: the sum of every slice, for the share of total. */
  total?: number;
  slice?: boolean;
  showTotal?: boolean;
}) {
  if (!active || !payload?.length) return null;

  const entries = payload
    .filter((entry) => entry?.value != null)
    .map((entry) => ({
      name: String(entry.name ?? ""),
      value: Number(entry.value) || 0,
      color: entry.color ?? entry.payload?.color ?? entry.payload?.fill,
    }));
  const categoryIndex = swatch ? (payload[0]?.payload?.index as number | undefined) : undefined;
  if (swatch && categoryIndex !== undefined && entries[0])
    entries[0].color = swatch(categoryIndex) ?? entries[0].color;
  if (!entries.length) return null;

  const heading = slice ? entries[0]!.name : String(label ?? "");
  const sum = entries.reduce((acc, entry) => acc + entry.value, 0);

  return (
    <div
      className="easel-tooltip pointer-events-none min-w-[152px] max-w-[260px] rounded-[6px] bg-[var(--bg-tooltip)] px-2.5 py-2 text-[12px] leading-[16px] text-white/90"
      style={{ boxShadow: "var(--shadow-popover)" }}
    >
      <div className="truncate font-medium">{heading || "Empty"}</div>
      <div className="mt-1 flex flex-col gap-0.5">
        {slice ? (
          <TooltipRow
            color={entries[0]!.color}
            name={measureLabel}
            value={formatValue(entries[0]!.value)}
            hint={total ? formatPercent(entries[0]!.value / total) : undefined}
          />
        ) : (
          entries.map((entry, i) => (
            <TooltipRow
              key={`${entry.name}-${i}`}
              color={entry.color}
              name={entries.length === 1 ? measureLabel : entry.name}
              value={formatValue(entry.value)}
            />
          ))
        )}
        {showTotal && entries.length > 1 ? (
          <div className="mt-1 flex items-center justify-between gap-3 border-t border-white/15 pt-1">
            <span className="text-white/60">Total</span>
            <span className="font-medium tabular-nums">{formatValue(sum)}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function TooltipRow({
  color,
  name,
  value,
  hint,
}: {
  color?: string;
  name: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />
      <span className="truncate text-white/60">{name}</span>
      <span className="ml-auto shrink-0 font-medium tabular-nums">
        {value}
        {hint ? <span className="ml-1.5 font-normal text-white/60">{hint}</span> : null}
      </span>
    </div>
  );
}
