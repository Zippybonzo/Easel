"use client";

import { cn } from "@/lib/cn";
import {
  type GrafanaConfig,
  MAX_QUERIES,
  REFRESH_OPTIONS,
  newQuery,
  refIdFor,
} from "@/lib/grafana/config";
import { describeRange, shiftRange } from "@/lib/grafana/time";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Dialog, DialogContent } from "@/ui/dialog";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Database,
  Info,
  Plus,
  RefreshCw,
  ZoomOut,
} from "@/ui/icons";
import { Select } from "@/ui/inputs";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/ui/menu";
import { Tooltip } from "@/ui/tooltip";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useMemo, useState } from "react";
import { useBlockWidth } from "../block-chrome";
import { PanelBody } from "./grafana-panel";
import { OptionsPane } from "./options-pane";
import { QueryRow } from "./query-builder";
import { TimePicker } from "./time-picker";
import { type Datasource, useDatasources, useGrafanaQuery } from "./use-grafana";

const toolButton =
  "easel-hover flex h-8 items-center gap-1.5 rounded-[8px] px-2 text-[13px] font-medium shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)] disabled:opacity-40";

function DatasourcePicker({
  value,
  datasources,
  defaultUid,
  onChange,
}: {
  value: string;
  datasources: Datasource[] | null;
  defaultUid: string | null;
  onChange: (uid: string) => void;
}) {
  const fallback =
    datasources?.find((d) => d.uid === defaultUid) ??
    datasources?.find((d) => d.isDefault) ??
    datasources?.[0];
  return (
    <Select
      value={value || "__default"}
      onValueChange={(v) => onChange(v === "__default" ? "" : v)}
      placeholder="Data source"
      className="h-8 max-w-[260px] rounded-[8px] px-2 shadow-[inset_0_0_0_1px_var(--border)]"
      options={[
        {
          value: "__default",
          label: fallback ? `Default (${fallback.name})` : "Default data source",
          icon: <Database size={14} className="text-[var(--text-tertiary)]" />,
        },
        ...(datasources ?? []).map((d) => ({
          value: d.uid,
          label: d.name,
          icon: <Database size={14} className="text-[var(--text-tertiary)]" />,
        })),
      ]}
    />
  );
}

/** Grafana's time controls: shift back, the picker, shift forward, zoom out. */
export function TimeControls({
  config,
  onRange,
  compact,
}: {
  config: GrafanaConfig;
  onRange: (range: GrafanaConfig["range"]) => void;
  compact?: boolean;
}) {
  return (
    <div className="flex items-center">
      <Tooltip label="Move back">
        <button
          type="button"
          aria-label="Move the time range back"
          onClick={() => onRange(shiftRange(config.range, -1))}
          className={cn(toolButton, "rounded-r-none px-1.5")}
        >
          <ChevronLeft size={14} />
        </button>
      </Tooltip>
      <TimePicker value={config.range} onChange={onRange}>
        <button type="button" className={cn(toolButton, "-ml-px rounded-none")}>
          <Clock size={14} className="text-[var(--text-secondary)]" />
          <span
            className={cn("truncate tabular-nums", compact ? "max-w-[140px]" : "max-w-[260px]")}
          >
            {describeRange(config.range)}
          </span>
          <ChevronDown size={13} className="text-[var(--text-tertiary)]" />
        </button>
      </TimePicker>
      <Tooltip label="Move forward">
        <button
          type="button"
          aria-label="Move the time range forward"
          disabled={config.range.to === "now"}
          onClick={() => onRange(shiftRange(config.range, 1))}
          className={cn(toolButton, "-ml-px rounded-none px-1.5")}
        >
          <ChevronRight size={14} />
        </button>
      </Tooltip>
      <Tooltip label="Zoom out">
        <button
          type="button"
          aria-label="Zoom out the time range"
          onClick={() => onRange(shiftRange(config.range, "out"))}
          className={cn(toolButton, "-ml-px rounded-l-none px-1.5")}
        >
          <ZoomOut size={14} />
        </button>
      </Tooltip>
    </div>
  );
}

function RefreshPicker({
  loading,
  refresh,
  onRun,
  onRefresh,
}: {
  loading: boolean;
  refresh: number;
  onRun: () => void;
  onRefresh: (seconds: number) => void;
}) {
  const label = REFRESH_OPTIONS.find((r) => r.value === refresh)?.label ?? "Off";
  return (
    <div className="flex items-center">
      <Tooltip label="Run queries (Ctrl or ⌘ + Enter in code)">
        <button type="button" onClick={onRun} className={cn(toolButton, "rounded-r-none")}>
          <RefreshCw size={14} className={loading ? "easel-spin" : undefined} />
          Run
        </button>
      </Tooltip>
      <Menu>
        <MenuTrigger asChild>
          <button
            type="button"
            aria-label={`Auto refresh: ${label}`}
            className={cn(
              toolButton,
              "-ml-px rounded-l-none px-2",
              refresh && "text-[var(--accent)]",
            )}
          >
            {refresh ? label : null}
            <ChevronDown size={13} className="text-[var(--text-tertiary)]" />
          </button>
        </MenuTrigger>
        <MenuContent align="end" className="min-w-[140px]">
          <div className="px-2 pb-1 pt-1.5 text-[12px] font-medium text-[var(--text-tertiary)]">
            Auto refresh
          </div>
          <MenuRadioGroup value={String(refresh)} onValueChange={(v) => onRefresh(Number(v))}>
            {REFRESH_OPTIONS.map((r) => (
              <MenuRadioItem key={r.value} value={String(r.value)}>
                {r.label}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuContent>
      </Menu>
    </div>
  );
}

/**
 * The panel editor: a live preview on top, the queries under it, and the visualisation's
 * options at the side. Nothing is saved to the block until Save.
 */
export function GrafanaEditor({
  open,
  initial,
  defaultDatasourceUid,
  onSave,
  onClose,
}: {
  open: boolean;
  initial: GrafanaConfig;
  defaultDatasourceUid: string | null;
  onSave: (config: GrafanaConfig) => void;
  onClose: () => void;
}) {
  const [config, setConfig] = useState(initial);
  const [measure, width] = useBlockWidth();
  const [node, setNode] = useState<HTMLElement | null>(null);
  const confirm = useConfirm();
  const { datasources, error: dsError } = useDatasources(open);
  const dirty = useMemo(
    () => JSON.stringify(config) !== JSON.stringify(initial),
    [config, initial],
  );
  const query = useGrafanaQuery(config, { enabled: open, node, width, debounceMs: 700 });

  const effectiveDs =
    config.datasourceUid ||
    defaultDatasourceUid ||
    datasources?.find((d) => d.isDefault)?.uid ||
    datasources?.[0]?.uid ||
    "";

  const set = (patch: Partial<GrafanaConfig>) => setConfig((c) => ({ ...c, ...patch }));
  const errors = new Map((query.data?.errors ?? []).map((e) => [e.refId, e.message]));

  const close = async () => {
    if (
      dirty &&
      !(await confirm({
        title: "Discard your changes to this chart?",
        confirmLabel: "Discard",
      }))
    )
      return;
    onClose();
  };

  const addQuery = () => {
    const used = new Set(config.queries.map((q) => q.refId));
    let i = 0;
    while (used.has(refIdFor(i))) i++;
    set({ queries: [...config.queries, { ...newQuery(i), refId: refIdFor(i) }] });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && void close()}>
      <DialogContent
        maxWidth={1360}
        fullScreenOnMobile
        hideClose
        className="flex flex-col sm:h-[min(920px,94vh)]"
        onKeyDown={(e) => e.stopPropagation()}
        // Escape in the PromQL editor closes its autocomplete, not the whole chart editor.
        onEscapeKeyDown={(e) => {
          if ((e.target as Element | null)?.closest?.(".cm-editor")) e.preventDefault();
        }}
        aria-describedby={undefined}
      >
        <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border)] px-3 py-2 sm:px-4">
          <DialogPrimitive.Title className="mr-1 text-[14px] font-semibold">
            Edit chart
          </DialogPrimitive.Title>
          <DatasourcePicker
            value={config.datasourceUid}
            datasources={datasources}
            defaultUid={defaultDatasourceUid}
            onChange={(datasourceUid) => set({ datasourceUid })}
          />
          <span className="flex-1" />
          <TimeControls config={config} onRange={(range) => set({ range })} />
          <RefreshPicker
            loading={query.loading}
            refresh={config.refresh}
            onRun={query.refetch}
            onRefresh={(refresh) => set({ refresh })}
          />
          <span className="mx-1 hidden h-5 w-px bg-[var(--border)] sm:block" />
          <Button size="sm" variant="ghost" onClick={() => void close()}>
            Discard
          </Button>
          <Button size="sm" variant="primary" onClick={() => onSave(config)}>
            Save
          </Button>
        </header>
        {dsError ? (
          <p className="shrink-0 border-b border-[var(--border)] bg-[var(--color-bg-red)] px-4 py-1.5 text-[13px] text-[var(--color-text-red)]">
            {dsError}
          </p>
        ) : null}
        <div className="grid min-h-0 flex-1 grid-rows-[auto] overflow-y-auto bg-[var(--bg-secondary)] md:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_340px] md:overflow-hidden">
          <div className="easel-scroll flex min-w-0 flex-col gap-3 p-3 sm:p-4 md:overflow-y-auto">
            <div className="flex h-[280px] shrink-0 flex-col rounded-[12px] bg-[var(--bg-primary)] px-3 pb-3 pt-2.5 shadow-[inset_0_0_0_1px_var(--border)] sm:h-[320px]">
              <div className="flex h-6 min-w-0 shrink-0 items-center gap-1.5">
                <span
                  className={cn(
                    "min-w-0 truncate text-[14px] font-semibold",
                    !config.title && "font-normal text-[var(--text-tertiary)]",
                  )}
                >
                  {config.title || "Untitled chart"}
                </span>
                {config.description ? (
                  <Tooltip label={config.description}>
                    <span className="inline-flex text-[var(--text-tertiary)]">
                      <Info size={13} />
                    </span>
                  </Tooltip>
                ) : null}
                <span className="ml-auto shrink-0 text-[12px] tabular-nums text-[var(--text-tertiary)]">
                  {query.data
                    ? `${query.data.series.length} series${query.tookMs !== null ? ` · ${query.tookMs} ms` : ""}`
                    : ""}
                </span>
              </div>
              <div
                ref={(el) => {
                  measure(el);
                  setNode(el);
                }}
                className="mt-1.5 min-h-0 flex-1"
              >
                <PanelBody
                  config={config}
                  state={query}
                  width={width}
                  hasQueries={query.hasQueries}
                />
              </div>
            </div>
            {query.error && query.data ? (
              <p role="alert" className="text-[13px] text-[var(--danger)]">
                {query.error}
              </p>
            ) : null}
            <div className="flex items-center gap-2 pt-1">
              <h3 className="text-[13px] font-semibold">Queries</h3>
              <span className="rounded-[5px] bg-[var(--bg-active)] px-1.5 text-[11px] font-medium tabular-nums text-[var(--text-secondary)]">
                {config.queries.length}
              </span>
            </div>
            {config.queries.map((q, index) => (
              <QueryRow
                key={q.refId}
                query={q}
                datasourceUid={effectiveDs}
                error={errors.get(q.refId)}
                canRemove={config.queries.length > 1}
                canDuplicate={config.queries.length < MAX_QUERIES}
                onRun={query.refetch}
                onChange={(next) =>
                  set({ queries: config.queries.map((x, i) => (i === index ? next : x)) })
                }
                onRemove={() => set({ queries: config.queries.filter((_, i) => i !== index) })}
                onDuplicate={() => {
                  if (config.queries.length >= MAX_QUERIES) return;
                  const used = new Set(config.queries.map((x) => x.refId));
                  let i = 0;
                  while (used.has(refIdFor(i))) i++;
                  const copy = { ...q, refId: refIdFor(i) };
                  set({
                    queries: [
                      ...config.queries.slice(0, index + 1),
                      copy,
                      ...config.queries.slice(index + 1),
                    ],
                  });
                }}
              />
            ))}
            <Button
              size="sm"
              variant="outline"
              className="w-fit bg-[var(--bg-primary)]"
              disabled={config.queries.length >= MAX_QUERIES}
              onClick={addQuery}
            >
              <Plus size={14} />
              Add query
            </Button>
          </div>
          <aside
            aria-label="Chart options"
            className="easel-scroll min-w-0 border-t border-[var(--border)] bg-[var(--bg-primary)] md:overflow-y-auto md:border-l md:border-t-0"
          >
            <OptionsPane config={config} set={set} />
          </aside>
        </div>
      </DialogContent>
    </Dialog>
  );
}
