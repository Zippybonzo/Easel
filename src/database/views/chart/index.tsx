"use client";

import { apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Select, Switch } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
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
import { useDatabase } from "../../ui/context";

type ChartSeries = {
  key: string;
  label: string;
  color: string;
  points: { x: string; y: number }[];
};

const HEIGHTS = { small: 220, medium: 320, large: 460 };

export function ChartView({ store }: { store: DatabaseStore }) {
  const { database, view, updateView } = store;
  const { openRow } = useDatabase();
  const [data, setData] = useState<{
    series: ChartSeries[];
    categories: string[];
    total: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  const options = (view?.options ?? {}) as ChartOptions;

  useEffect(() => {
    if (!database || !view) return;
    setLoading(true);
    apiPost<{ series: ChartSeries[]; categories: string[]; total: number }>(
      `/api/databases/${database.pageId}/aggregate`,
      { filter: view.filter ?? null, options },
    )
      .then(setData)
      .catch(() => setData(null))
      .finally(() => setLoading(false));
  }, [database?.pageId, view?.id, JSON.stringify(view?.filter), JSON.stringify(options)]);

  if (!database || !view) return null;

  const rows = useMemo(() => {
    if (!data) return [];
    return data.categories.map((category, i) => {
      const entry: Record<string, unknown> = { name: category };
      for (const series of data.series) entry[series.label] = series.points[i]?.y ?? 0;
      return entry;
    });
  }, [data]);

  const height = HEIGHTS[options.height ?? "medium"];

  return (
    <div className="flex flex-col">
      <div className="mb-2 flex items-center gap-1">
        <Popover>
          <PopoverTrigger asChild>
            <Button size="sm" variant="subtle">
              Chart settings
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[280px] p-3">
            <ChartSettings store={store} options={options} />
          </PopoverContent>
        </Popover>
        <span className="ml-auto text-[12px] text-[var(--text-tertiary)]">
          {data ? `${data.total.toLocaleString("en-GB")} total` : ""}
        </span>
      </div>

      {loading ? (
        <div className="flex items-center justify-center" style={{ height }}>
          <Loader2 size={20} className="animate-spin text-[var(--text-tertiary)]" />
        </div>
      ) : !data || !rows.length ? (
        <div
          className="flex items-center justify-center text-[14px] text-[var(--text-tertiary)]"
          style={{ height }}
        >
          No data to chart yet
        </div>
      ) : options.chartType === "number" ? (
        <div className="flex flex-col items-start justify-center py-8">
          <span className="text-[48px] font-semibold leading-none tabular-nums">
            {data.total.toLocaleString("en-GB")}
          </span>
          <span className="mt-1 text-[13px] text-[var(--text-tertiary)]">
            {aggregationLabels[options.yAxis?.aggregation ?? "count_all"]}
          </span>
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={height}>
          {options.chartType === "line" ? (
            <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 8, left: 0 }}>
              {options.gridLines !== false ? (
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
              ) : null}
              <XAxis dataKey="name" tick={{ fontSize: 12, fill: "var(--text-tertiary)" }} />
              <YAxis tick={{ fontSize: 12, fill: "var(--text-tertiary)" }} width={44} />
              <Tooltip content={<ChartTooltip />} />
              {options.showLegend !== false ? <Legend wrapperStyle={{ fontSize: 12 }} /> : null}
              {data.series.map((series) => (
                <Line
                  key={series.key}
                  dataKey={series.label}
                  stroke={series.color}
                  strokeWidth={2}
                  dot={false}
                  type={options.smoothLines ? "monotone" : "linear"}
                />
              ))}
            </LineChart>
          ) : options.chartType === "donut" ? (
            <PieChart>
              <Tooltip content={<ChartTooltip />} />
              {options.showLegend !== false ? <Legend wrapperStyle={{ fontSize: 12 }} /> : null}
              <Pie
                data={rows.map((r) => ({
                  name: r.name as string,
                  value: Number(r[data.series[0]?.label ?? "Total"] ?? 0),
                }))}
                dataKey="value"
                nameKey="name"
                innerRadius="55%"
                outerRadius="80%"
                paddingAngle={1}
                label={options.showDataLabels ? { fontSize: 12 } : false}
              >
                {rows.map((_, i) => (
                  <Cell
                    key={i}
                    fill={data.series[0]?.color ?? "var(--accent)"}
                    fillOpacity={1 - i * 0.08}
                  />
                ))}
              </Pie>
            </PieChart>
          ) : (
            <BarChart
              data={rows}
              layout={options.orientation === "horizontal" ? "vertical" : "horizontal"}
              margin={{ top: 8, right: 12, bottom: 8, left: 0 }}
            >
              {options.gridLines !== false ? (
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
              ) : null}
              {options.orientation === "horizontal" ? (
                <>
                  <XAxis type="number" tick={{ fontSize: 12, fill: "var(--text-tertiary)" }} />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={120}
                    tick={{ fontSize: 12, fill: "var(--text-tertiary)" }}
                  />
                </>
              ) : (
                <>
                  <XAxis dataKey="name" tick={{ fontSize: 12, fill: "var(--text-tertiary)" }} />
                  <YAxis tick={{ fontSize: 12, fill: "var(--text-tertiary)" }} width={44} />
                </>
              )}
              <Tooltip content={<ChartTooltip />} cursor={{ fill: "var(--bg-hover)" }} />
              {options.showLegend !== false ? <Legend wrapperStyle={{ fontSize: 12 }} /> : null}
              {data.series.map((series) => (
                <Bar
                  key={series.key}
                  dataKey={series.label}
                  fill={series.color}
                  stackId={options.groupBy?.stacked ? "stack" : undefined}
                  radius={[3, 3, 0, 0]}
                  maxBarSize={48}
                >
                  {options.showDataLabels ? (
                    <LabelList dataKey={series.label} position="top" fontSize={11} />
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

function ChartTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div
      className="rounded-[4px] bg-[var(--bg-primary)] px-2 py-1.5 text-[12px]"
      style={{ boxShadow: "var(--shadow-popover)" }}
    >
      <div className="mb-1 font-medium">{label}</div>
      {payload.map((entry: any) => (
        <div key={entry.name} className="flex items-center gap-1.5">
          <span
            className="h-2 w-2 rounded-full"
            style={{ background: entry.color ?? entry.fill }}
          />
          <span className="text-[var(--text-secondary)]">{entry.name}</span>
          <span className="ml-auto font-medium tabular-nums">{entry.value}</span>
        </div>
      ))}
    </div>
  );
}

function ChartSettings({ store, options }: { store: DatabaseStore; options: ChartOptions }) {
  const { database, updateView } = store;
  if (!database) return null;
  const patch = (next: Partial<ChartOptions>) =>
    updateView({ options: { ...options, ...next } as any });

  return (
    <div className="flex flex-col gap-2">
      <Select
        value={options.chartType ?? "bar"}
        onValueChange={(chartType) => patch({ chartType: chartType as any })}
        options={[
          { value: "bar", label: "Bar" },
          { value: "line", label: "Line" },
          { value: "donut", label: "Donut" },
          { value: "number", label: "Number" },
        ]}
      />
      <Select
        value={options.xAxis?.propertyId ?? ""}
        onValueChange={(propertyId) =>
          patch({ xAxis: { ...(options.xAxis ?? {}), propertyId } as any })
        }
        placeholder="X axis"
        options={database.properties.map((p) => ({ value: p.id, label: p.name }))}
      />
      <Select
        value={options.yAxis?.aggregation ?? "count_all"}
        onValueChange={(aggregation) =>
          patch({ yAxis: { ...(options.yAxis ?? {}), aggregation: aggregation as any } })
        }
        options={(["count_all", "sum", "average", "median", "min", "max"] as const).map((a) => ({
          value: a,
          label: aggregationLabels[a],
        }))}
      />
      {options.yAxis?.aggregation !== "count_all" ? (
        <Select
          value={options.yAxis?.propertyId ?? ""}
          onValueChange={(propertyId) =>
            patch({ yAxis: { ...(options.yAxis ?? { aggregation: "sum" }), propertyId } })
          }
          placeholder="Y axis property"
          options={database.properties
            .filter((p) => ["number", "formula", "rollup"].includes(p.type))
            .map((p) => ({ value: p.id, label: p.name }))}
        />
      ) : null}
      <Select
        value={options.groupBy?.propertyId ?? ""}
        onValueChange={(propertyId) =>
          patch({ groupBy: propertyId ? { propertyId, stacked: options.groupBy?.stacked } : null })
        }
        placeholder="Group by (optional)"
        options={[
          { value: "", label: "None" },
          ...database.properties
            .filter((p) =>
              ["select", "status", "multi_select", "person", "checkbox"].includes(p.type),
            )
            .map((p) => ({ value: p.id, label: p.name })),
        ]}
      />
      <label className="flex items-center justify-between text-[13px]">
        Stacked
        <Switch
          checked={!!options.groupBy?.stacked}
          onCheckedChange={(v) =>
            patch({ groupBy: options.groupBy ? { ...options.groupBy, stacked: v } : null })
          }
        />
      </label>
      <label className="flex items-center justify-between text-[13px]">
        Horizontal
        <Switch
          checked={options.orientation === "horizontal"}
          onCheckedChange={(v) => patch({ orientation: v ? "horizontal" : "vertical" })}
        />
      </label>
      <label className="flex items-center justify-between text-[13px]">
        Data labels
        <Switch
          checked={!!options.showDataLabels}
          onCheckedChange={(v) => patch({ showDataLabels: v })}
        />
      </label>
      <label className="flex items-center justify-between text-[13px]">
        Legend
        <Switch
          checked={options.showLegend !== false}
          onCheckedChange={(v) => patch({ showLegend: v })}
        />
      </label>
      <label className="flex items-center justify-between text-[13px]">
        Grid lines
        <Switch
          checked={options.gridLines !== false}
          onCheckedChange={(v) => patch({ gridLines: v })}
        />
      </label>
      <Select
        value={options.height ?? "medium"}
        onValueChange={(height) => patch({ height: height as any })}
        options={[
          { value: "small", label: "Small" },
          { value: "medium", label: "Medium" },
          { value: "large", label: "Large" },
        ]}
      />
      <Select
        value={options.colorScheme ?? "default"}
        onValueChange={(colorScheme) => patch({ colorScheme })}
        options={[
          { value: "default", label: "Default colours" },
          { value: "blue", label: "Blue" },
          { value: "green", label: "Green" },
          { value: "warm", label: "Warm" },
          { value: "mono", label: "Monochrome" },
        ]}
      />
    </div>
  );
}
