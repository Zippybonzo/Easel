"use client";

import { apiPost } from "@/lib/fetcher";
import { EmptyState } from "@/ui/empty-state";
import { BarChart3, Settings2 } from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { DatabaseViewSkeleton } from "@/ui/skeleton";
import { useEffect, useState } from "react";
import type { DatabaseStore } from "../../store";
import { aggregationLabels } from "../../types";
import type { ChartOptions } from "../../types";
import { useDatabase } from "../../ui/context";
import {
  CHART_HEIGHTS,
  ChartCanvas,
  type ChartData,
  formatValue,
  hasChartData,
} from "./chart-canvas";
import { ChartSettingsPanel } from "./chart-settings";

// The last data each chart drew, so returning to a chart redraws it at once and then refreshes.
const chartCache = new Map<string, ChartData | null>();

export function ChartView({ store }: { store: DatabaseStore }) {
  const { database, view, updateView } = store;
  const { readOnly } = useDatabase();
  const [data, setData] = useState<ChartData | null>(() =>
    view ? (chartCache.get(view.id) ?? null) : null,
  );
  const [loading, setLoading] = useState(() => !view || !chartCache.has(view.id));

  const options = (view?.options ?? {}) as ChartOptions;
  const optionsKey = JSON.stringify(options);
  const filterKey = JSON.stringify(view?.filter ?? null);

  useEffect(() => {
    if (!database || !view) return;
    let cancelled = false;
    if (!chartCache.has(view.id)) setLoading(true);
    apiPost<ChartData>(`/api/databases/${database.pageId}/aggregate`, {
      filter: view.filter ?? null,
      options,
    })
      .then((result) => {
        if (cancelled) return;
        chartCache.set(view.id, result);
        setData(result);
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

  if (!database || !view) return null;

  const height = CHART_HEIGHTS[options.height ?? "medium"];
  const measureLabel = aggregationLabels[options.yAxis?.aggregation ?? "count_all"];
  const xLabel = database.properties.find((p) => p.id === options.xAxis?.propertyId)?.name ?? "";

  return (
    <div className="flex flex-col">
      <div className="mb-3 flex items-center gap-1">
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="easel-hover flex h-7 items-center gap-1.5 rounded-[8px] px-2 text-[14px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Settings2 size={14} /> Chart settings
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-[300px] p-1">
            <ChartSettingsPanel
              properties={database.properties}
              options={{ ...options, chartType: options.chartType ?? "bar" }}
              disabled={readOnly}
              onChange={(patch) => updateView({ options: { ...options, ...patch } })}
            />
          </PopoverContent>
        </Popover>
        <span className="ml-auto text-[12px] tabular-nums text-[var(--text-tertiary)]">
          {data ? `${measureLabel.toLowerCase()}: ${formatValue(data.total)}` : ""}
        </span>
      </div>

      {loading ? (
        <div style={{ height }} aria-busy>
          <DatabaseViewSkeleton layout="chart" />
        </div>
      ) : !hasChartData(data) ? (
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
        <ChartCanvas
          data={data}
          options={options}
          height={height}
          measureLabel={measureLabel}
          xLabel={xLabel}
        />
      )}
    </div>
  );
}
