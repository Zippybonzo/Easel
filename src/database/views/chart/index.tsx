"use client";

import { apiPost } from "@/lib/fetcher";
import { EmptyState } from "@/ui/empty-state";
import { Select, Switch } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { BarChart3, Loader2, Settings2 } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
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
import type { DatabaseStore } from "../../store";
import { aggregationLabels } from "../../types";
import type { ChartOptions } from "../../types";

type ChartSeries = {
  key: string;
  label: string;
  color: string;
  points: { x: string; y: number }[];
};

type ChartData = {
  series: ChartSeries[];
  categories: string[];
  categoryColors?: string[];
  total: number;
};

const HEIGHTS = { small: 220, medium: 320, large: 460 };

const axisTick = { fontSize: 12, fill: "var(--text-tertiary)" } as const;
const axisLine = { stroke: "var(--border)" } as const;

/** Charts show measured values, so keep fractions but never trailing noise. */
const formatValue = (value: number) =>
  Number.isFinite(value)
    ? value.toLocaleString("en-GB", { maximumFractionDigits: 2 })
    : String(value);

/** Shared so a slice's label and its tooltip never quote different percentages. */
const formatPercent = (fraction: number) => {
  const percent = fraction * 100;
  return `${percent >= 10 ? Math.round(percent) : Number(percent.toFixed(1))}%`;
};

const formatTick = (value: number) =>
  Math.abs(value) >= 10000
    ? value.toLocaleString("en-GB", { notation: "compact", maximumFractionDigits: 1 })
    : formatValue(value);

export function ChartView({ store }: { store: DatabaseStore }) {
  const { database, view } = store;
  const [data, setData] = useState<ChartData | null>(null);
  const [loading, setLoading] = useState(true);

  const options = (view?.options ?? {}) as ChartOptions;
  const optionsKey = JSON.stringify(options);
  const filterKey = JSON.stringify(view?.filter ?? null);

  useEffect(() => {
    if (!database || !view) return;
    let cancelled = false;
    setLoading(true);
    apiPost<ChartData>(`/api/databases/${database.pageId}/aggregate`, {
      filter: view.filter ?? null,
      options,
    })
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch(() => {
        if (!cancelled) setData(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [database?.pageId, view?.id, filterKey, optionsKey]);

  // Recharts wants one object per category, keyed by series id — labels can repeat
  // (two "Empty" buckets, say) so they are never safe to use as data keys.
  const rows = useMemo(() => {
    if (!data) return [];
    return data.categories.map((category, i) => {
      const entry: Record<string, unknown> = { name: category };
      for (const series of data.series) entry[series.key] = series.points[i]?.y ?? 0;
      return entry;
    });
  }, [data]);

  /** A donut has no second dimension: every slice is the whole category. */
  const donutSlices = useMemo(() => {
    if (!data) return [];
    // `fill` rather than `color`: recharts reads it for both the sector and the legend.
    return data.categories.map((category, i) => ({
      name: category,
      value: data.series.reduce((sum, s) => sum + (s.points[i]?.y ?? 0), 0),
      fill: data.categoryColors?.[i] ?? data.series[0]?.color ?? "var(--accent)",
    }));
  }, [data]);

  if (!database || !view) return null;

  const height = HEIGHTS[options.height ?? "medium"];
  const measureLabel = aggregationLabels[options.yAxis?.aggregation ?? "count_all"];
  const xLabel = database.properties.find((p) => p.id === options.xAxis?.propertyId)?.name ?? "";
  const axisTitle = (value: string, vertical: boolean) =>
    value
      ? {
          value,
          position: vertical ? ("insideLeft" as const) : ("insideBottom" as const),
          angle: vertical ? -90 : 0,
          offset: vertical ? 10 : -4,
          style: { fontSize: 12, fill: "var(--text-tertiary)", textAnchor: "middle" as const },
        }
      : undefined;
  const donutTotal = donutSlices.reduce((sum, slice) => sum + slice.value, 0);
  const stacked = !!options.groupBy?.stacked && data != null && data.series.length > 1;
  // With no group to distinguish, bars take the colour of their category — but only
  // while there are few enough of them for a legend of categories to stay readable.
  const colorByCategory = data != null && data.series.length === 1 && data.categories.length <= 12;
  const categoryPayload = colorByCategory
    ? data.categories.map((category, i) => ({
        value: category,
        type: "rect" as const,
        id: category,
        color: data.categoryColors?.[i] ?? data.series[0]?.color,
      }))
    : undefined;

  return (
    <div className="flex flex-col">
      <div className="mb-3 flex items-center gap-1">
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="easel-hover flex h-7 items-center gap-1.5 rounded-[6px] px-2 text-[14px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Settings2 size={14} /> Chart settings
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-[296px] p-2">
            <ChartSettings store={store} options={options} />
          </PopoverContent>
        </Popover>
        <span className="ml-auto text-[12px] tabular-nums text-[var(--text-tertiary)]">
          {data ? `${measureLabel.toLowerCase()}: ${formatValue(data.total)}` : ""}
        </span>
      </div>

      {loading ? (
        <div className="flex items-center justify-center" style={{ height }}>
          <Loader2 size={20} className="easel-spin text-[var(--text-tertiary)]" />
        </div>
      ) : !data || !rows.length ? (
        <div className="flex items-center justify-center" style={{ height }}>
          <EmptyState
            compact
            icon={<BarChart3 size={18} />}
            title="Nothing to chart yet"
            description="Add some rows, or pick a different property in chart settings."
          />
        </div>
      ) : options.chartType === "number" ? (
        <div className="flex flex-col items-start justify-center py-8">
          <span className="text-[52px] font-bold leading-none tabular-nums">
            {formatValue(data.total)}
          </span>
          <span className="mt-1 text-[13px] text-[var(--text-tertiary)]">{measureLabel}</span>
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={height}>
          {options.chartType === "line" ? (
            <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
              {options.gridLines !== false ? (
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
              ) : null}
              <XAxis
                dataKey="name"
                tick={axisTick}
                axisLine={axisLine}
                tickLine={false}
                tickMargin={8}
                height={xLabel ? 44 : 30}
                label={axisTitle(xLabel, false)}
              />
              <YAxis
                tick={axisTick}
                axisLine={false}
                tickLine={false}
                tickFormatter={formatTick}
                width={60}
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
            <PieChart margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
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
                {donutSlices.map((slice) => (
                  <Cell key={slice.name} fill={slice.fill} />
                ))}
              </Pie>
            </PieChart>
          ) : (
            <BarChart
              data={rows}
              layout={options.orientation === "horizontal" ? "vertical" : "horizontal"}
              margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
            >
              {options.gridLines !== false ? (
                <CartesianGrid
                  stroke="var(--border)"
                  strokeDasharray="3 3"
                  vertical={options.orientation === "horizontal"}
                  horizontal={options.orientation !== "horizontal"}
                />
              ) : null}
              {options.orientation === "horizontal"
                ? [
                    <XAxis
                      key="axis1"
                      type="number"
                      tick={axisTick}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={formatTick}
                      height={44}
                      label={axisTitle(measureLabel, false)}
                    />,
                    <YAxis
                      key="axis2"
                      type="category"
                      dataKey="name"
                      width={120}
                      tick={axisTick}
                      axisLine={axisLine}
                      tickLine={false}
                      tickMargin={8}
                    />,
                  ]
                : [
                    <XAxis
                      key="axis3"
                      dataKey="name"
                      tick={axisTick}
                      axisLine={axisLine}
                      tickLine={false}
                      tickMargin={8}
                      height={xLabel ? 44 : 30}
                      label={axisTitle(xLabel, false)}
                    />,
                    <YAxis
                      key="axis4"
                      tick={axisTick}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={formatTick}
                      width={60}
                      label={axisTitle(measureLabel, true)}
                    />,
                  ]}
              <Tooltip
                content={<ChartTooltip measureLabel={measureLabel} showTotal={stacked} />}
                cursor={{ fill: "var(--bg-hover)" }}
              />
              {options.showLegend !== false ? (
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
                  maxBarSize={48}
                >
                  {colorByCategory
                    ? rows.map((_, index) => (
                        <Cell key={index} fill={data.categoryColors?.[index] ?? series.color} />
                      ))
                    : null}
                  {options.showDataLabels ? (
                    <LabelList
                      dataKey={series.key}
                      position={options.orientation === "horizontal" ? "right" : "top"}
                      fontSize={11}
                      fill="var(--text-tertiary)"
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
      )}
    </div>
  );
}

/** Rounds only the outer end of a bar, so stacked segments stay flush. */
function barRadius(
  options: ChartOptions,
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
        <span key={`${entry.value}-${i}`} className="flex items-center gap-1.5 text-[12px]">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ background: entry.color ?? entry.payload?.fill }}
          />
          <span className="text-[var(--text-secondary)]">{entry.value}</span>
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
}: {
  active?: boolean;
  payload?: any[];
  label?: unknown;
  measureLabel: string;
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
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />
      <span className="truncate text-white/60">{name}</span>
      <span className="ml-auto shrink-0 font-medium tabular-nums">
        {value}
        {hint ? <span className="ml-1.5 font-normal text-white/45">{hint}</span> : null}
      </span>
    </div>
  );
}

const settingRowClass =
  "flex min-h-7 items-center justify-between gap-3 px-1 text-[13px] text-[var(--text-secondary)]";

function SettingRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={settingRowClass}>
      <span className="shrink-0">{label}</span>
      {children}
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onCheckedChange,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (value: boolean) => void;
}) {
  return (
    <label className={settingRowClass}>
      <span className="shrink-0">{label}</span>
      <Switch checked={checked} onCheckedChange={onCheckedChange} />
    </label>
  );
}

function SettingLabel({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-[26px] items-center px-1 text-[12px] font-medium text-[var(--text-tertiary)]">
      {children}
    </div>
  );
}

const settingSelectClass =
  "-mr-1 max-w-[172px] shrink overflow-hidden text-[13px] [&>span]:truncate";

function ChartSettings({ store, options }: { store: DatabaseStore; options: ChartOptions }) {
  const { database, updateView } = store;
  if (!database) return null;
  const patch = (next: Partial<ChartOptions>) =>
    updateView({ options: { ...options, ...next } as any });

  const chartType = options.chartType ?? "bar";
  const isNumber = chartType === "number";
  const isDonut = chartType === "donut";
  const isBar = chartType === "bar";
  const isLine = chartType === "line";
  const aggregation = options.yAxis?.aggregation ?? "count_all";

  return (
    <div className="flex flex-col">
      <SettingLabel>Data</SettingLabel>
      <SettingRow label="Chart type">
        <Select
          className={settingSelectClass}
          value={chartType}
          onValueChange={(value) => patch({ chartType: value as any })}
          options={[
            { value: "bar", label: "Bar" },
            { value: "line", label: "Line" },
            { value: "donut", label: "Donut" },
            { value: "number", label: "Number" },
          ]}
        />
      </SettingRow>
      {!isNumber ? (
        <SettingRow label={isDonut ? "Slice by" : "X axis"}>
          <Select
            className={settingSelectClass}
            value={options.xAxis?.propertyId ?? ""}
            onValueChange={(propertyId) =>
              patch({ xAxis: { ...(options.xAxis ?? {}), propertyId } as any })
            }
            placeholder="Select a property"
            options={database.properties.map((p) => ({ value: p.id, label: p.name }))}
          />
        </SettingRow>
      ) : null}
      <SettingRow label="Measure">
        <Select
          className={settingSelectClass}
          value={aggregation}
          onValueChange={(value) =>
            patch({ yAxis: { ...(options.yAxis ?? {}), aggregation: value as any } })
          }
          options={(["count_all", "sum", "average", "median", "min", "max"] as const).map((a) => ({
            value: a,
            label: aggregationLabels[a],
          }))}
        />
      </SettingRow>
      {aggregation !== "count_all" ? (
        <SettingRow label="Of property">
          <Select
            className={settingSelectClass}
            value={options.yAxis?.propertyId ?? ""}
            onValueChange={(propertyId) =>
              patch({ yAxis: { ...(options.yAxis ?? { aggregation: "sum" }), propertyId } })
            }
            placeholder="Select a property"
            options={database.properties
              .filter((p) => ["number", "formula", "rollup"].includes(p.type))
              .map((p) => ({ value: p.id, label: p.name }))}
          />
        </SettingRow>
      ) : null}
      {isBar || isLine ? (
        <SettingRow label="Group by">
          <Select
            className={settingSelectClass}
            value={options.groupBy?.propertyId ?? ""}
            onValueChange={(propertyId) =>
              patch({
                groupBy: propertyId ? { propertyId, stacked: options.groupBy?.stacked } : null,
              })
            }
            placeholder="None"
            options={[
              { value: "", label: "None" },
              ...database.properties
                .filter((p) =>
                  ["select", "status", "multi_select", "person", "checkbox"].includes(p.type),
                )
                .map((p) => ({ value: p.id, label: p.name })),
            ]}
          />
        </SettingRow>
      ) : null}

      {!isNumber ? (
        <>
          <div className="my-1 h-px bg-[var(--border)]" />
          <SettingLabel>Display</SettingLabel>
          {isBar && options.groupBy?.propertyId ? (
            <ToggleRow
              label="Stacked"
              checked={!!options.groupBy.stacked}
              onCheckedChange={(v) => patch({ groupBy: { ...options.groupBy!, stacked: v } })}
            />
          ) : null}
          {isBar ? (
            <ToggleRow
              label="Horizontal"
              checked={options.orientation === "horizontal"}
              onCheckedChange={(v) => patch({ orientation: v ? "horizontal" : "vertical" })}
            />
          ) : null}
          {isLine ? (
            <ToggleRow
              label="Smooth lines"
              checked={!!options.smoothLines}
              onCheckedChange={(v) => patch({ smoothLines: v })}
            />
          ) : null}
          {!isLine ? (
            <ToggleRow
              label={isDonut ? "Percentages" : "Data labels"}
              checked={!!options.showDataLabels}
              onCheckedChange={(v) => patch({ showDataLabels: v })}
            />
          ) : null}
          <ToggleRow
            label="Legend"
            checked={options.showLegend !== false}
            onCheckedChange={(v) => patch({ showLegend: v })}
          />
          {!isDonut ? (
            <ToggleRow
              label="Grid lines"
              checked={options.gridLines !== false}
              onCheckedChange={(v) => patch({ gridLines: v })}
            />
          ) : null}
          <SettingRow label="Height">
            <Select
              className={settingSelectClass}
              value={options.height ?? "medium"}
              onValueChange={(height) => patch({ height: height as any })}
              options={[
                { value: "small", label: "Small" },
                { value: "medium", label: "Medium" },
                { value: "large", label: "Large" },
              ]}
            />
          </SettingRow>
          <SettingRow label="Colours">
            <Select
              className={settingSelectClass}
              value={options.colorScheme ?? "default"}
              onValueChange={(colorScheme) => patch({ colorScheme })}
              options={[
                { value: "default", label: "Default" },
                { value: "blue", label: "Blue" },
                { value: "green", label: "Green" },
                { value: "warm", label: "Warm" },
                { value: "mono", label: "Monochrome" },
              ]}
            />
          </SettingRow>
        </>
      ) : null}
    </div>
  );
}
