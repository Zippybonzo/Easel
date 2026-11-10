"use client";

import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import { EmptyState } from "@/ui/empty-state";
import { ArrowUpRight, BarChart3, ListFilter, Settings2 } from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { DatabaseViewSkeleton } from "@/ui/skeleton";
import { Tooltip } from "@/ui/tooltip";
import { useEffect, useState } from "react";
import type { DatabaseStore } from "../../store";
import { aggregationLabels } from "../../types";
import type { ChartOptions } from "../../types";
import { useDatabase } from "../../ui/context";
import { FilterEditor } from "../../ui/filter-editor";
import {
  CHART_HEIGHTS,
  ChartCanvas,
  type ChartData,
  formatValue,
  hasChartData,
} from "./chart-canvas";
import { ChartSettingsPanel } from "./chart-settings";
import { CHART_TYPES } from "./chart-types";

// The last data each chart drew, so returning to a chart redraws it at once and then refreshes.
const chartCache = new Map<string, ChartData | null>();

/** A chart embedded in a page: it carries its own title and compact controls. */
export type ChartEmbed = {
  title: string;
  onTitleChange?: (title: string) => void;
  onOpenSource?: () => void;
};

const countConditions = (filter: any): number =>
  (filter?.conditions ?? []).reduce(
    (n: number, c: any) => n + ("conditions" in c ? countConditions(c) : 1),
    0,
  );

const embedButton =
  "easel-hover flex h-6 items-center gap-1 rounded-[6px] px-1.5 text-[12px] font-medium text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] aria-pressed:bg-[var(--bg-active)] aria-pressed:text-[var(--text-primary)]";

function EmbedTitle({
  embed,
  fallback,
  readOnly,
}: { embed: ChartEmbed; fallback: string; readOnly: boolean }) {
  const [draft, setDraft] = useState(embed.title);
  useEffect(() => setDraft(embed.title), [embed.title]);
  if (readOnly || !embed.onTitleChange)
    return (
      <div className="min-w-0 flex-1 truncate text-[14px] font-semibold text-[var(--text-primary)]">
        {embed.title || fallback}
      </div>
    );
  const commit = () => {
    const next = draft.trim();
    if (next !== embed.title) embed.onTitleChange?.(next);
  };
  return (
    <input
      data-bare
      value={draft}
      placeholder={fallback}
      aria-label="Chart title"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setDraft(embed.title);
          e.currentTarget.blur();
        }
      }}
      className="min-w-0 flex-1 truncate bg-transparent text-[14px] font-semibold text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
    />
  );
}

export function ChartView({ store, embed }: { store: DatabaseStore; embed?: ChartEmbed }) {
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
  const chartType = options.chartType ?? "bar";
  const filterCount = countConditions(view.filter);
  const setOptions = (patch: Partial<ChartOptions>) =>
    updateView({ options: { ...options, ...patch } });

  const settings = (
    <ChartSettingsPanel
      properties={database.properties}
      options={{ ...options, chartType }}
      disabled={readOnly}
      onChange={setOptions}
    />
  );

  const header = embed ? (
    <div className="mb-2 flex flex-col gap-0.5">
      <div className="flex min-h-[26px] items-center gap-1">
        <EmbedTitle
          embed={embed}
          fallback={database.title || "Untitled chart"}
          readOnly={readOnly}
        />
        <div
          data-chart-controls=""
          className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-100 focus-within:opacity-100 group-hover/chart:opacity-100 has-[[data-state=open]]:opacity-100 max-sm:opacity-100"
        >
          {readOnly ? null : (
            <>
              {CHART_TYPES.map(({ type, label, Icon }) => (
                <Tooltip key={type} label={label}>
                  <button
                    type="button"
                    aria-label={`${label} chart`}
                    aria-pressed={chartType === type}
                    onClick={() => setOptions({ chartType: type })}
                    className={cn(embedButton, "w-6 justify-center px-0")}
                  >
                    <Icon size={14} />
                  </button>
                </Tooltip>
              ))}
              <span className="mx-1 h-3.5 w-px bg-[var(--border)]" />
              <Popover>
                <PopoverTrigger asChild>
                  <button type="button" aria-label="Filter" className={embedButton}>
                    <ListFilter size={14} />
                    {filterCount ? <span className="tabular-nums">{filterCount}</span> : null}
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-auto p-0">
                  <FilterEditor store={store} />
                </PopoverContent>
              </Popover>
              <Popover>
                <PopoverTrigger asChild>
                  <button type="button" aria-label="Chart settings" className={embedButton}>
                    <Settings2 size={14} />
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-[300px] p-1">
                  {settings}
                </PopoverContent>
              </Popover>
            </>
          )}
          {embed.onOpenSource ? (
            <Tooltip label="Open the source database">
              <button
                type="button"
                aria-label="Open the source database"
                onClick={embed.onOpenSource}
                className={cn(embedButton, "w-6 justify-center px-0")}
              >
                <ArrowUpRight size={14} />
              </button>
            </Tooltip>
          ) : null}
        </div>
      </div>
      <div className="truncate text-[12px] text-[var(--text-tertiary)]">
        {[
          chartType === "number" ? measureLabel : `${measureLabel}${xLabel ? ` by ${xLabel}` : ""}`,
          filterCount ? `${filterCount} ${filterCount === 1 ? "filter" : "filters"}` : null,
          embed.title ? database.title : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </div>
    </div>
  ) : null;

  return (
    <div
      className={cn(
        "flex flex-col",
        embed &&
          "group/chart rounded-[10px] border border-[var(--border)] bg-[var(--bg-primary)] px-4 pb-3 pt-3",
      )}
    >
      {header}
      <div className={cn("mb-3 flex items-center gap-1", embed && "hidden")}>
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="easel-hover flex h-7 items-center gap-1.5 rounded-[8px] px-2 text-[14px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Settings2 size={14} /> Chart settings
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-[300px] p-1">{settings}</PopoverContent>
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
