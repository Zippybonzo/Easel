"use client";

import type { GrafanaConfig } from "@/lib/grafana/config";
import { AlertCircle, Loader2 } from "@/ui/icons";
import dynamic from "next/dynamic";
import type { QueryState } from "./use-grafana";

const GrafanaChart = dynamic(() => import("./grafana-chart"), {
  ssr: false,
  loading: () => <div className="easel-skeleton h-full w-full rounded-[8px]" />,
});

/** The chart area: first-load skeleton, errors, empty states, then the chart itself. */
export function PanelBody({
  config,
  state,
  width,
  hasQueries,
}: {
  config: GrafanaConfig;
  state: QueryState;
  width: number;
  hasQueries: boolean;
}) {
  if (!hasQueries)
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-[var(--text-tertiary)]">
        Add a query to see a chart
      </div>
    );
  if (!state.data && state.error)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center">
        <AlertCircle size={18} className="text-[var(--danger)]" />
        <p className="max-w-[460px] text-[13px] text-[var(--text-secondary)] [overflow-wrap:anywhere]">
          {state.error}
        </p>
      </div>
    );
  if (!state.data)
    return <div className="easel-skeleton h-full w-full rounded-[8px]" aria-busy="true" />;
  const errors = state.data.errors;
  const onlyErrors = errors.length > 0 && state.data.series.length === 0;
  return (
    <div className="relative h-full w-full">
      {onlyErrors ? (
        <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center">
          <AlertCircle size={18} className="text-[var(--danger)]" />
          <p className="max-w-[520px] font-mono text-[12px] text-[var(--text-secondary)] [overflow-wrap:anywhere]">
            {errors.map((e) => `${e.refId}: ${e.message}`).join("\n")}
          </p>
        </div>
      ) : (
        <GrafanaChart
          config={config}
          series={state.data.series}
          width={width}
          window={state.data.window}
        />
      )}
      {state.loading ? (
        <Loader2
          size={13}
          aria-label="Refreshing"
          className="easel-spin pointer-events-none absolute right-1 top-1 text-[var(--text-tertiary)]"
        />
      ) : null}
    </div>
  );
}
