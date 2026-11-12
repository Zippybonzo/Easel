"use client";

import { cn } from "@/lib/cn";
import {
  type GrafanaConfig,
  type GrafanaViz,
  type LineStyle,
  MAX_QUERIES,
  RANGES,
  REDUCERS,
  REFRESH_OPTIONS,
  THRESHOLD_COLORS,
  type ThresholdColor,
  UNITS,
  VIZ_LABELS,
  newQuery,
  refIdFor,
  thresholdHex,
} from "@/lib/grafana/config";
import { Button, iconButtonSmClass } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Dialog, DialogContent } from "@/ui/dialog";
import {
  BarChart3,
  BarChartHorizontal,
  Gauge,
  Hash,
  LineChart,
  Plus,
  RefreshCw,
  Table2,
  X,
} from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { type ReactNode, useMemo, useState } from "react";
import { useBlockWidth } from "../block-chrome";
import { PanelBody } from "./grafana-panel";
import { QueryRow } from "./query-builder";
import { type Datasource, useDatasources, useGrafanaQuery } from "./use-grafana";

const VIZ_ICONS: Record<GrafanaViz, ReactNode> = {
  timeseries: <LineChart size={18} />,
  bars: <BarChart3 size={18} />,
  stat: <Hash size={18} />,
  gauge: <Gauge size={18} />,
  bargauge: <BarChartHorizontal size={18} />,
  table: <Table2 size={18} />,
};

function OptionGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-b border-[var(--border)] px-4 py-3 last:border-b-0">
      <h3 className="text-[12px] font-medium text-[var(--text-secondary)]">{title}</h3>
      {children}
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-3 text-[13px]">
      <span className="shrink-0 text-[var(--text-primary)]">{label}</span>
      <div className="flex min-w-0 justify-end">{children}</div>
    </div>
  );
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="easel-segmented flex w-full rounded-[8px] bg-[var(--bg-secondary)] p-0.5"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          data-active={value === o.value || undefined}
          onClick={() => onChange(o.value)}
          className="h-6 flex-1 rounded-[6px] px-2 text-[12px] font-medium text-[var(--text-secondary)]"
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A number field that can be blank, for "auto" decimals, min and max. */
function OptionalNumber({
  value,
  onChange,
  placeholder = "Auto",
  label,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  placeholder?: string;
  label: string;
}) {
  const [draft, setDraft] = useState(value === null ? "" : String(value));
  return (
    <Input
      aria-label={label}
      inputMode="decimal"
      value={draft}
      placeholder={placeholder}
      className="h-7 w-[96px] text-right tabular-nums text-[13px]"
      onKeyDown={(e) => e.stopPropagation()}
      onChange={(e) => {
        setDraft(e.target.value);
        const t = e.target.value.trim();
        if (!t) onChange(null);
        else if (Number.isFinite(Number(t))) onChange(Number(t));
      }}
    />
  );
}

function ColorDot({
  value,
  onChange,
}: { value: ThresholdColor; onChange: (c: ThresholdColor) => void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Colour: ${value}`}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] hover:bg-[var(--bg-hover)]"
        >
          <span className="h-3.5 w-3.5 rounded-full" style={{ background: thresholdHex[value] }} />
        </button>
      </PopoverTrigger>
      <PopoverContent className="flex gap-1 p-1.5">
        {THRESHOLD_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={c}
            aria-pressed={c === value}
            onClick={() => onChange(c)}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-[8px] hover:bg-[var(--bg-hover)]",
              c === value && "bg-[var(--bg-active)]",
            )}
          >
            <span className="h-3.5 w-3.5 rounded-full" style={{ background: thresholdHex[c] }} />
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

function Options({
  config,
  set,
}: { config: GrafanaConfig; set: (patch: Partial<GrafanaConfig>) => void }) {
  const timeBased = config.viz === "timeseries" || config.viz === "bars";
  return (
    <>
      <OptionGroup title="Visualisation">
        <div role="radiogroup" aria-label="Visualisation" className="grid grid-cols-3 gap-1.5">
          {(Object.keys(VIZ_LABELS) as GrafanaViz[]).map((viz) => (
            <button
              key={viz}
              type="button"
              role="radio"
              aria-checked={config.viz === viz}
              onClick={() => set({ viz })}
              className={cn(
                "easel-hover flex h-[58px] flex-col items-center justify-center gap-1 rounded-[8px] text-[11px] font-medium shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)]",
                config.viz === viz
                  ? "bg-[var(--accent-bg)] text-[var(--accent)] shadow-[inset_0_0_0_1px_var(--accent)]"
                  : "text-[var(--text-secondary)]",
              )}
            >
              {VIZ_ICONS[viz]}
              {VIZ_LABELS[viz]}
            </button>
          ))}
        </div>
      </OptionGroup>

      {timeBased ? (
        <OptionGroup title="Graph">
          <Segmented<LineStyle>
            label="Style"
            value={config.viz === "bars" && config.lineStyle === "area" ? "line" : config.lineStyle}
            onChange={(lineStyle) => set({ lineStyle })}
            options={
              config.viz === "bars"
                ? [
                    { value: "line", label: "Grouped" },
                    { value: "stacked", label: "Stacked" },
                  ]
                : [
                    { value: "line", label: "Lines" },
                    { value: "area", label: "Area" },
                    { value: "stacked", label: "Stacked" },
                  ]
            }
          />
          <Field label="Legend">
            <Select
              value={config.legend}
              onValueChange={(legend) => set({ legend: legend as GrafanaConfig["legend"] })}
              options={[
                { value: "auto", label: "Auto" },
                { value: "bottom", label: "Bottom" },
                { value: "right", label: "Right" },
                { value: "hidden", label: "Hidden" },
              ]}
            />
          </Field>
        </OptionGroup>
      ) : (
        <OptionGroup title="Value">
          <Field label={config.viz === "table" ? "Value on narrow blocks" : "Calculation"}>
            <Select
              value={config.reducer}
              onValueChange={(reducer) => set({ reducer: reducer as GrafanaConfig["reducer"] })}
              options={REDUCERS}
            />
          </Field>
        </OptionGroup>
      )}

      <OptionGroup title="Standard options">
        <Field label="Unit">
          <Select
            value={config.unit}
            onValueChange={(unit) => set({ unit: unit as GrafanaConfig["unit"] })}
            options={UNITS.map((u) => ({ value: u.id, label: u.label }))}
          />
        </Field>
        <Field label="Decimals">
          <OptionalNumber
            label="Decimals"
            value={config.decimals}
            onChange={(decimals) =>
              set({
                decimals: decimals === null ? null : Math.max(0, Math.min(6, Math.round(decimals))),
              })
            }
          />
        </Field>
        <Field label="Min">
          <OptionalNumber label="Min" value={config.min} onChange={(min) => set({ min })} />
        </Field>
        <Field label="Max">
          <OptionalNumber label="Max" value={config.max} onChange={(max) => set({ max })} />
        </Field>
      </OptionGroup>

      {!timeBased ? (
        <OptionGroup title="Thresholds">
          {[...config.thresholds]
            .map((t, i) => ({ t, i }))
            .sort((a, b) => b.t.value - a.t.value)
            .map(({ t, i }) => (
              <div key={i} className="flex items-center gap-1.5">
                <ColorDot
                  value={t.color}
                  onChange={(color) =>
                    set({
                      thresholds: config.thresholds.map((x, j) => (j === i ? { ...x, color } : x)),
                    })
                  }
                />
                <OptionalNumber
                  label="Threshold value"
                  value={t.value}
                  placeholder="0"
                  onChange={(value) =>
                    value !== null &&
                    set({
                      thresholds: config.thresholds.map((x, j) => (j === i ? { ...x, value } : x)),
                    })
                  }
                />
                <span className="flex-1" />
                <button
                  type="button"
                  aria-label="Remove threshold"
                  className={iconButtonSmClass}
                  onClick={() => set({ thresholds: config.thresholds.filter((_, j) => j !== i) })}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          <div className="flex items-center gap-1.5">
            <ColorDot value={config.baseColor} onChange={(baseColor) => set({ baseColor })} />
            <span className="text-[13px] text-[var(--text-secondary)]">Base</span>
          </div>
          <button
            type="button"
            disabled={config.thresholds.length >= 10}
            onClick={() => {
              const top = Math.max(0, ...config.thresholds.map((t) => t.value));
              const used = new Set(config.thresholds.map((t) => t.color));
              const color =
                (["yellow", "orange", "red", "purple", "blue"] as const).find(
                  (c) => !used.has(c),
                ) ?? "red";
              set({ thresholds: [...config.thresholds, { value: top + 10, color }] });
            }}
            className="easel-hover flex h-7 w-fit items-center gap-1.5 rounded-[8px] px-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            <Plus size={14} />
            Threshold
          </button>
        </OptionGroup>
      ) : null}

      <OptionGroup title="Refresh">
        <Field label="Auto refresh">
          <Select
            value={String(config.refresh)}
            onValueChange={(v) => set({ refresh: Number(v) })}
            options={REFRESH_OPTIONS.map((r) => ({ value: String(r.value), label: r.label }))}
          />
        </Field>
      </OptionGroup>
    </>
  );
}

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
      className="max-w-[240px]"
      options={[
        {
          value: "__default",
          label: fallback ? `Default (${fallback.name})` : "Default data source",
        },
        ...(datasources ?? []).map((d) => ({ value: d.uid, label: d.name })),
      ]}
    />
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
        maxWidth={1240}
        fullScreenOnMobile
        hideClose
        className="flex flex-col sm:h-[min(880px,92vh)]"
        onKeyDown={(e) => e.stopPropagation()}
        // Escape in the PromQL editor closes its autocomplete, not the whole chart editor.
        onEscapeKeyDown={(e) => {
          if ((e.target as Element | null)?.closest?.(".cm-editor")) e.preventDefault();
        }}
        aria-describedby={undefined}
      >
        <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border)] px-4 py-2.5">
          <DialogPrimitive.Title className="sr-only">Edit Grafana chart</DialogPrimitive.Title>
          <Input
            value={config.title}
            onChange={(e) => set({ title: e.target.value })}
            onKeyDown={(e) => e.stopPropagation()}
            placeholder="Untitled chart"
            aria-label="Chart title"
            className="h-8 min-w-[160px] flex-1 border-none bg-transparent text-[15px] font-semibold shadow-none focus:bg-[var(--bg-input)]"
          />
          <div className="flex flex-wrap items-center gap-1">
            <DatasourcePicker
              value={config.datasourceUid}
              datasources={datasources}
              defaultUid={defaultDatasourceUid}
              onChange={(datasourceUid) => set({ datasourceUid })}
            />
            <Select
              value={config.range}
              onValueChange={(range) => set({ range: range as GrafanaConfig["range"] })}
              options={RANGES.map((r) => ({ value: r.key, label: r.label }))}
            />
            <Button size="sm" variant="outline" onClick={query.refetch} loading={query.loading}>
              {!query.loading ? <RefreshCw size={14} /> : null}
              Run
            </Button>
          </div>
          <div className="flex items-center gap-1.5">
            <Button size="sm" variant="ghost" onClick={() => void close()}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" onClick={() => onSave(config)}>
              Save
            </Button>
          </div>
        </header>
        {dsError ? (
          <p className="shrink-0 border-b border-[var(--border)] bg-[var(--color-bg-red)] px-4 py-1.5 text-[13px] text-[var(--color-text-red)]">
            {dsError}
          </p>
        ) : null}
        <div className="grid min-h-0 flex-1 grid-rows-[auto] overflow-y-auto md:grid-cols-[minmax(0,1fr)_300px] md:overflow-hidden">
          <div className="easel-scroll flex min-w-0 flex-col gap-3 p-4 md:overflow-y-auto">
            <div
              ref={(el) => {
                measure(el);
                setNode(el);
              }}
              className="h-[260px] shrink-0 rounded-[10px] p-2 shadow-[inset_0_0_0_1px_var(--border)] sm:h-[300px]"
            >
              {config.title ? (
                <div className="truncate px-1 pb-1 text-[13px] font-medium">{config.title}</div>
              ) : null}
              <div className={config.title ? "h-[calc(100%-24px)]" : "h-full"}>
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
            {config.queries.map((q, index) => (
              <QueryRow
                key={q.refId}
                query={q}
                datasourceUid={effectiveDs}
                error={errors.get(q.refId)}
                canRemove={config.queries.length > 1}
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
              className="w-fit"
              disabled={config.queries.length >= MAX_QUERIES}
              onClick={addQuery}
            >
              <Plus size={14} />
              Add query
            </Button>
          </div>
          <aside
            aria-label="Chart options"
            className="easel-scroll min-w-0 border-t border-[var(--border)] md:overflow-y-auto md:border-l md:border-t-0"
          >
            <Options config={config} set={set} />
          </aside>
        </div>
      </DialogContent>
    </Dialog>
  );
}
