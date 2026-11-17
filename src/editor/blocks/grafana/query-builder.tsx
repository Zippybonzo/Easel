"use client";

import { cn } from "@/lib/cn";
import { type GrafanaQuery, STEP_PATTERN, VERBOSE_LEGEND } from "@/lib/grafana/config";
import {
  DEFAULT_RANGE,
  LABEL_OPS,
  type LabelFilter,
  OPERATIONS,
  type OpDef,
  type QueryOp,
  newOp,
  opDef,
  parsePromQL,
  renderPromQL,
  renderSelector,
} from "@/lib/grafana/promql";
import { iconButtonSmClass } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Code2,
  Copy,
  CopyPlus,
  Database,
  Eye,
  EyeOff,
  Info,
  Plus,
  Trash2,
  X,
} from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import dynamic from "next/dynamic";
import { type ReactNode, useState } from "react";
import { type ComboItem, Combobox } from "./combobox";
import { QueryAsk } from "./query-ask";
import {
  fetchLabelNames,
  fetchLabelValues,
  fetchMetricMetadata,
  fetchMetricNames,
} from "./use-grafana";

// CodeMirror and the PromQL grammar only load once someone switches a query to code.
const PromQLEditor = dynamic(() => import("./promql-editor").then((m) => m.PromQLEditor), {
  ssr: false,
  loading: () => <div className="easel-skeleton h-[34px] w-full rounded-[6px]" />,
});

const RANGE_SUGGESTIONS = ["$__rate_interval", "$__interval", "1m", "5m", "15m", "1h", "6h", "1d"];

const withBuilder = (query: GrafanaQuery, patch: Partial<GrafanaQuery>): GrafanaQuery => {
  const next = { ...query, ...patch };
  return { ...next, expr: renderPromQL(next) };
};

const regexEscape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A field label in Grafana's style, with an optional ⓘ that explains it. */
export function FieldLabel({
  children,
  hint,
  htmlFor,
}: {
  children: ReactNode;
  hint?: string;
  htmlFor?: string;
}) {
  return (
    <span className="flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
      {htmlFor ? <label htmlFor={htmlFor}>{children}</label> : children}
      {hint ? (
        <Tooltip label={hint}>
          <span className="inline-flex cursor-help text-[var(--text-tertiary)]" aria-label={hint}>
            <Info size={12} />
          </span>
        </Tooltip>
      ) : null}
    </span>
  );
}

function MetricPicker({
  query,
  datasourceUid,
  onChange,
}: {
  query: GrafanaQuery;
  datasourceUid: string;
  onChange: (next: GrafanaQuery) => void;
}) {
  return (
    <Combobox
      value={query.metric}
      placeholder="Select a metric"
      searchPlaceholder="Search metrics by name or description…"
      triggerLabel="Metric"
      icon={<Database size={14} className="shrink-0 text-[var(--text-tertiary)]" />}
      className="w-full"
      width={480}
      allowCustom
      countNoun="metrics"
      empty="No metrics match"
      load={async () => {
        const [names, metadata] = await Promise.all([
          fetchMetricNames(datasourceUid),
          fetchMetricMetadata(datasourceUid),
        ]);
        return names.map(
          (name): ComboItem => ({
            value: name,
            detail: metadata[name]?.[0]?.type,
            description: metadata[name]?.[0]?.help,
          }),
        );
      }}
      onChange={(metric) => onChange(withBuilder(query, { metric }))}
    />
  );
}

function LabelRow({
  filter,
  index,
  query,
  datasourceUid,
  onChange,
}: {
  filter: LabelFilter;
  index: number;
  query: GrafanaQuery;
  datasourceUid: string;
  onChange: (next: GrafanaQuery) => void;
}) {
  const set = (patch: Partial<LabelFilter>) =>
    onChange(
      withBuilder(query, {
        labels: query.labels.map((l, i) => (i === index ? { ...l, ...patch } : l)),
      }),
    );
  // Suggest from the series the other filters already narrow to.
  const others = renderSelector(
    query.metric,
    query.labels.filter((l, i) => i !== index && l.label && l.value),
  );
  const regex = filter.op === "=~" || filter.op === "!~";
  return (
    <div className="flex min-w-0 items-center gap-1">
      <Combobox
        value={filter.label}
        placeholder="Label"
        searchPlaceholder="Search labels…"
        triggerLabel="Label name"
        className="w-[38%] min-w-[96px] max-w-[190px]"
        width={280}
        allowCustom
        countNoun="labels"
        load={async () =>
          (await fetchLabelNames(datasourceUid, others))
            .filter((l) => l !== "__name__")
            .map((value) => ({ value }))
        }
        onChange={(label) => set({ label })}
      />
      <Select
        value={filter.op}
        onValueChange={(op) => set({ op: op as LabelFilter["op"] })}
        options={LABEL_OPS.map((op) => ({
          value: op,
          label: <span className="font-mono">{op}</span>,
        }))}
        className="h-8 shrink-0 rounded-[6px] bg-[var(--bg-input)] px-1.5 shadow-[inset_0_0_0_1px_var(--border)]"
      />
      <Combobox
        value={filter.value}
        placeholder="Value"
        searchPlaceholder={regex ? "Pick values or type a regex…" : "Search values…"}
        triggerLabel="Label value"
        className="min-w-0 flex-1"
        width={320}
        allowCustom
        countNoun="values"
        disabled={!filter.label}
        load={async () =>
          (await fetchLabelValues(datasourceUid, filter.label, others)).map((value) => ({ value }))
        }
        onChange={(value) => {
          // With a regex matcher, picking a value adds it as an alternative, like Grafana.
          if (regex && filter.value && value !== filter.value && !filter.value.includes(value))
            set({ value: `${filter.value}|${regexEscape(value)}` });
          else set({ value: regex ? regexEscape(value) : value });
        }}
      />
      <Tooltip label="Remove filter">
        <button
          type="button"
          aria-label="Remove filter"
          className={iconButtonSmClass}
          onClick={() =>
            onChange(withBuilder(query, { labels: query.labels.filter((_, i) => i !== index) }))
          }
        >
          <X size={14} />
        </button>
      </Tooltip>
    </div>
  );
}

function OperationCard({
  op,
  def,
  index,
  query,
  datasourceUid,
  onChange,
}: {
  op: QueryOp;
  def: OpDef;
  index: number;
  query: GrafanaQuery;
  datasourceUid: string;
  onChange: (next: GrafanaQuery) => void;
}) {
  const set = (patch: Partial<QueryOp>) =>
    onChange(
      withBuilder(query, { ops: query.ops.map((o, i) => (i === index ? { ...o, ...patch } : o)) }),
    );
  const move = (delta: number) => {
    const ops = [...query.ops];
    const [item] = ops.splice(index, 1);
    ops.splice(index + delta, 0, item!);
    onChange(withBuilder(query, { ops }));
  };
  const remove = () =>
    onChange(withBuilder(query, { ops: query.ops.filter((_, i) => i !== index) }));
  const grouped = def.kind === "agg" || def.kind === "aggParam";
  const selector = renderSelector(query.metric, query.labels);

  return (
    <div className="group/op flex w-full min-w-0 flex-col overflow-hidden rounded-[8px] bg-[var(--bg-primary)] shadow-[inset_0_0_0_1px_var(--border)] @min-[520px]:w-[232px]">
      <div className="flex min-w-0 items-center gap-0.5 border-b border-[var(--border)] bg-[var(--bg-secondary)] py-1 pl-2.5 pr-1">
        <span className="min-w-0 flex-1 truncate font-mono text-[13px] font-medium">
          {def.label}
        </span>
        <Tooltip label={def.description}>
          <span className="flex h-6 w-6 cursor-help items-center justify-center text-[var(--text-tertiary)]">
            <Info size={13} />
          </span>
        </Tooltip>
        <button
          type="button"
          aria-label="Move earlier"
          disabled={index === 0}
          onClick={() => move(-1)}
          className={iconButtonSmClass}
        >
          <ArrowLeft size={13} />
        </button>
        <button
          type="button"
          aria-label="Move later"
          disabled={index === query.ops.length - 1}
          onClick={() => move(1)}
          className={iconButtonSmClass}
        >
          <ArrowRight size={13} />
        </button>
        <button
          type="button"
          aria-label={`Remove ${def.label}`}
          onClick={remove}
          className={iconButtonSmClass}
        >
          <X size={13} />
        </button>
      </div>
      <div className="flex flex-col gap-2 p-2.5">
        {def.kind === "range" ? (
          <label className="flex flex-col gap-1">
            <FieldLabel hint="How far back each point looks. $__rate_interval lets Grafana pick a safe window for rate().">
              Range
            </FieldLabel>
            <Input
              value={op.range ?? DEFAULT_RANGE}
              list="grafana-range-suggestions"
              onChange={(e) => set({ range: e.target.value })}
              onKeyDown={(e) => e.stopPropagation()}
              className="h-7 font-mono text-[12px]"
            />
          </label>
        ) : null}
        {def.param !== undefined && def.kind !== "agg" ? (
          <label className="flex flex-col gap-1">
            <FieldLabel>{def.paramLabel ?? "Value"}</FieldLabel>
            <Input
              type="number"
              step="any"
              value={op.param ?? def.param}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (e.target.value !== "" && Number.isFinite(n)) set({ param: n });
              }}
              onKeyDown={(e) => e.stopPropagation()}
              className="h-7 tabular-nums text-[12px]"
            />
          </label>
        ) : null}
        {grouped ? (
          <div className="flex flex-col gap-1">
            <div
              role="radiogroup"
              aria-label="Grouping"
              className="easel-segmented flex w-fit rounded-[5px] bg-[var(--bg-secondary)] p-0.5"
            >
              {(["by", "without"] as const).map((mode) => {
                const on = (mode === "without") === !!op.without;
                return (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    data-active={on || undefined}
                    onClick={() => set({ without: mode === "without" || undefined })}
                    className="h-5 rounded-[4px] px-2 text-[11px] font-medium text-[var(--text-secondary)]"
                  >
                    {mode === "by" ? "By" : "Without"}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-1">
              {(op.by ?? []).map((label) => (
                <span
                  key={label}
                  className="inline-flex h-6 items-center gap-0.5 rounded-[4px] bg-[var(--bg-secondary)] pl-1.5 font-mono text-[12px]"
                >
                  {label}
                  <button
                    type="button"
                    aria-label={`Remove ${label}`}
                    className="flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
                    onClick={() => set({ by: (op.by ?? []).filter((l) => l !== label) })}
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
              <Combobox
                value=""
                placeholder="Add label"
                searchPlaceholder="Search labels…"
                triggerLabel="Add a label"
                className="h-6 w-[104px] text-[12px]"
                width={260}
                allowCustom
                load={async () =>
                  (await fetchLabelNames(datasourceUid, selector))
                    .filter((l) => l !== "__name__" && !(op.by ?? []).includes(l))
                    .map((value) => ({ value }))
                }
                onChange={(label) => set({ by: [...(op.by ?? []), label] })}
              />
            </div>
          </div>
        ) : null}
        {def.kind === "fn" ? (
          <p className="text-[12px] leading-4 text-[var(--text-tertiary)]">{def.description}</p>
        ) : null}
      </div>
    </div>
  );
}

/** Grafana's "+ Operations": every operation, grouped, searchable by name and description. */
function AddOperation({ onAdd }: { onAdd: (id: string) => void }) {
  return (
    <Combobox
      value=""
      placeholder="Operations"
      searchPlaceholder="Search operations…"
      width={340}
      empty="No operations match"
      onChange={onAdd}
      load={() =>
        OPERATIONS.map((op) => ({
          value: op.id,
          label: op.label,
          description: op.description,
          group: op.group,
        }))
      }
      trigger={
        <button
          type="button"
          className="easel-hover flex h-8 items-center gap-1.5 self-center rounded-[6px] px-2.5 text-[13px] font-medium text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] data-[state=open]:bg-[var(--bg-hover)]"
        >
          <Plus size={14} />
          Operations
        </button>
      }
    />
  );
}

function PromQLPreview({ expr }: { expr: string }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 items-start gap-1 rounded-[6px] bg-[var(--bg-secondary)] py-1.5 pl-2.5 pr-1">
      <code
        className={cn(
          "min-w-0 flex-1 break-all py-0.5 font-mono text-[12px] leading-5",
          expr ? "text-[var(--text-primary)]" : "text-[var(--text-tertiary)]",
        )}
      >
        {expr || "Pick a metric to start a query"}
      </code>
      {expr ? (
        <Tooltip label={copied ? "Copied" : "Copy PromQL"}>
          <button
            type="button"
            aria-label="Copy PromQL"
            className={iconButtonSmClass}
            onClick={() =>
              void navigator.clipboard.writeText(expr).then(
                () => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1200);
                },
                () => toast("Couldn’t copy the query", { tone: "error" }),
              )
            }
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
          </button>
        </Tooltip>
      ) : null}
    </div>
  );
}

function Builder({
  query,
  datasourceUid,
  onChange,
}: {
  query: GrafanaQuery;
  datasourceUid: string;
  onChange: (next: GrafanaQuery) => void;
}) {
  return (
    <div className="flex flex-col gap-3.5">
      <div className="grid gap-3 @min-[620px]:grid-cols-[minmax(0,280px)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-1">
          <FieldLabel hint="The series to read. Search by name, or by the help text Prometheus has for it.">
            Metric
          </FieldLabel>
          <MetricPicker query={query} datasourceUid={datasourceUid} onChange={onChange} />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <FieldLabel hint="Keep only the series whose labels match. =~ and !~ take a regular expression.">
            Label filters
          </FieldLabel>
          {query.labels.map((filter, index) => (
            <LabelRow
              key={index}
              filter={filter}
              index={index}
              query={query}
              datasourceUid={datasourceUid}
              onChange={onChange}
            />
          ))}
          <button
            type="button"
            onClick={() =>
              onChange(
                withBuilder(query, {
                  labels: [...query.labels, { label: "", op: "=", value: "" }],
                }),
              )
            }
            className="easel-hover flex h-8 w-fit items-center gap-1.5 rounded-[6px] px-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus size={14} />
            Filter
          </button>
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <FieldLabel hint="Applied left to right, each wrapping the result before it.">
          Operations
        </FieldLabel>
        <div className="flex flex-wrap items-stretch gap-1.5">
          {query.ops.map((op, index) => {
            const def = opDef(op.id);
            return def ? (
              <div
                key={`${op.id}-${index}`}
                className="flex w-full items-stretch gap-1.5 @min-[520px]:w-auto"
              >
                <OperationCard
                  op={op}
                  def={def}
                  index={index}
                  query={query}
                  datasourceUid={datasourceUid}
                  onChange={onChange}
                />
                <ArrowRight
                  size={14}
                  aria-hidden
                  className="hidden shrink-0 self-center text-[var(--text-quaternary)] @min-[520px]:block"
                />
              </div>
            ) : null;
          })}
          <AddOperation
            onAdd={(id) => onChange(withBuilder(query, { ops: [...query.ops, newOp(id)] }))}
          />
        </div>
      </div>
      <datalist id="grafana-range-suggestions">
        {RANGE_SUGGESTIONS.map((r) => (
          <option key={r} value={r} />
        ))}
      </datalist>
      <PromQLPreview expr={query.expr} />
    </div>
  );
}

type LegendMode = "auto" | "verbose" | "custom";
const legendMode = (legend: string): LegendMode =>
  !legend ? "auto" : legend === VERBOSE_LEGEND ? "verbose" : "custom";

/** Grafana's per-query "Options": legend, min step and query type, collapsed to a summary. */
function QueryOptions({
  query,
  onChange,
}: {
  query: GrafanaQuery;
  onChange: (next: GrafanaQuery) => void;
}) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(query.minStep);
  const mode = legendMode(query.legend);
  const stepInvalid = !!step && !STEP_PATTERN.test(step);
  const summary = [
    `Legend: ${mode === "custom" ? query.legend : mode === "auto" ? "Auto" : "Verbose"}`,
    `Min step: ${query.minStep || "auto"}`,
    `Type: ${query.type === "instant" ? "Instant" : "Range"}`,
  ].join(" · ");

  return (
    <div className="rounded-[6px] bg-[var(--bg-secondary)]">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="easel-hover flex w-full min-w-0 items-center gap-1.5 rounded-[6px] px-2 py-1.5 text-left text-[13px] font-medium hover:bg-[var(--bg-hover)]"
      >
        <ChevronRight size={14} className="easel-chevron shrink-0" data-open={open} aria-hidden />
        Options
        {!open ? (
          <span className="min-w-0 truncate pl-1 font-normal text-[12px] text-[var(--text-tertiary)]">
            {summary}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="easel-fade flex flex-wrap items-end gap-x-4 gap-y-3 px-3 pb-3 pt-1">
          <div className="flex flex-col gap-1">
            <FieldLabel hint="Auto names series by the labels that tell them apart. Verbose shows every label. Custom takes a template such as {{instance}}.">
              Legend
            </FieldLabel>
            <div className="flex items-center gap-1.5">
              <Select
                value={mode}
                onValueChange={(v) =>
                  onChange({
                    ...query,
                    legend: v === "auto" ? "" : v === "verbose" ? VERBOSE_LEGEND : "{{instance}}",
                  })
                }
                options={[
                  { value: "auto", label: "Auto" },
                  { value: "verbose", label: "Verbose" },
                  { value: "custom", label: "Custom" },
                ]}
                className="h-8 w-[110px] rounded-[6px] bg-[var(--bg-input)] shadow-[inset_0_0_0_1px_var(--border)]"
              />
              {mode === "custom" ? (
                <Input
                  value={query.legend}
                  aria-label="Legend template"
                  placeholder="{{instance}}"
                  onChange={(e) => onChange({ ...query, legend: e.target.value || "{{instance}}" })}
                  onKeyDown={(e) => e.stopPropagation()}
                  className="w-[180px] font-mono text-[12px]"
                />
              ) : null}
            </div>
          </div>
          <label className="flex flex-col gap-1">
            <FieldLabel hint="The smallest gap between points, such as 1m or 5m. Leave empty to fit the chart’s width.">
              Min step
            </FieldLabel>
            <Input
              value={step}
              placeholder="auto"
              aria-invalid={stepInvalid || undefined}
              onChange={(e) => {
                setStep(e.target.value.trim());
                const next = e.target.value.trim();
                if (!next || STEP_PATTERN.test(next)) onChange({ ...query, minStep: next });
              }}
              onKeyDown={(e) => e.stopPropagation()}
              className={cn(
                "w-[96px] font-mono text-[12px]",
                stepInvalid && "shadow-[inset_0_0_0_1px_var(--danger)]",
              )}
            />
          </label>
          <div className="flex flex-col gap-1">
            <FieldLabel hint="Range draws the query over time. Instant reads one value at the end of the range, which is quicker for stats, gauges and tables.">
              Type
            </FieldLabel>
            <div
              role="radiogroup"
              aria-label="Query type"
              className="easel-segmented flex h-8 rounded-[6px] bg-[var(--bg-primary)] p-0.5 shadow-[inset_0_0_0_1px_var(--border)]"
            >
              {(["range", "instant"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={query.type === t}
                  data-active={query.type === t || undefined}
                  onClick={() => onChange({ ...query, type: t })}
                  className="rounded-[4px] px-3 text-[12px] font-medium text-[var(--text-secondary)]"
                >
                  {t === "range" ? "Range" : "Instant"}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** One query: the builder or a PromQL editor, its options, and its controls. */
export function QueryRow({
  query,
  datasourceUid,
  error,
  canRemove,
  canDuplicate,
  onChange,
  onRemove,
  onDuplicate,
  onRun,
}: {
  query: GrafanaQuery;
  datasourceUid: string;
  error?: string;
  canRemove: boolean;
  canDuplicate: boolean;
  onChange: (next: GrafanaQuery) => void;
  onRemove: () => void;
  onDuplicate: () => void;
  onRun: () => void;
}) {
  const confirm = useConfirm();
  const [collapsed, setCollapsed] = useState(false);

  const setMode = async (mode: "builder" | "code") => {
    if (mode === query.mode) return;
    if (mode === "code") return onChange({ ...query, mode });
    const parsed = parsePromQL(query.expr);
    if (parsed) return onChange(withBuilder(query, { ...parsed, mode }));
    const ok = await confirm({
      title: "Switch this query to the builder?",
      description:
        "The builder can’t show this PromQL, so switching starts the query over. Stay in code to keep it.",
      confirmLabel: "Start over in the builder",
    });
    if (ok) onChange(withBuilder(query, { mode, metric: "", labels: [], ops: [] }));
  };

  return (
    <section
      className={cn(
        "flex flex-col rounded-[8px] bg-[var(--bg-primary)] shadow-[inset_0_0_0_1px_var(--border)]",
        error && "shadow-[inset_0_0_0_1px_var(--color-text-red)]",
      )}
      aria-label={`Query ${query.refId}`}
    >
      <header className="flex min-w-0 flex-wrap items-center gap-2 rounded-t-[8px] border-b border-[var(--border)] px-2 py-1.5">
        <button
          type="button"
          aria-label={collapsed ? `Expand query ${query.refId}` : `Collapse query ${query.refId}`}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((c) => !c)}
          className={iconButtonSmClass}
        >
          <ChevronRight size={14} className="easel-chevron" data-open={!collapsed} aria-hidden />
        </button>
        <span
          className={cn(
            "flex h-6 min-w-6 items-center justify-center rounded-[4px] bg-[var(--accent-bg)] px-1.5 font-mono text-[12px] font-semibold text-[var(--accent)]",
            query.hide && "bg-[var(--bg-active)] text-[var(--text-tertiary)]",
          )}
        >
          {query.refId}
        </span>
        {collapsed || query.hide ? (
          <code className="min-w-0 flex-1 truncate font-mono text-[12px] text-[var(--text-secondary)]">
            {query.expr || "Empty query"}
          </code>
        ) : (
          <span className="flex-1" />
        )}
        <div
          role="radiogroup"
          aria-label="Query mode"
          className="easel-segmented flex rounded-[6px] bg-[var(--bg-secondary)] p-0.5"
        >
          {(["builder", "code"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={query.mode === mode}
              data-active={query.mode === mode || undefined}
              onClick={() => void setMode(mode)}
              className="flex h-6 items-center gap-1 rounded-[4px] px-2.5 text-[12px] font-medium text-[var(--text-secondary)]"
            >
              {mode === "code" ? <Code2 size={12} /> : null}
              {mode === "builder" ? "Builder" : "Code"}
            </button>
          ))}
        </div>
        <div className="flex items-center">
          <Tooltip label={query.hide ? "Show query" : "Hide query"}>
            <button
              type="button"
              aria-label={query.hide ? "Show query" : "Hide query"}
              aria-pressed={query.hide}
              onClick={() => onChange({ ...query, hide: !query.hide })}
              className={iconButtonSmClass}
            >
              {query.hide ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </Tooltip>
          <Tooltip label="Duplicate query">
            <button
              type="button"
              aria-label="Duplicate query"
              disabled={!canDuplicate}
              onClick={onDuplicate}
              className={iconButtonSmClass}
            >
              <CopyPlus size={14} />
            </button>
          </Tooltip>
          {canRemove ? (
            <Tooltip label="Remove query">
              <button
                type="button"
                aria-label="Remove query"
                onClick={onRemove}
                className={iconButtonSmClass}
              >
                <Trash2 size={14} />
              </button>
            </Tooltip>
          ) : null}
        </div>
      </header>
      {!collapsed ? (
        <div
          className={cn(
            "@container flex flex-col gap-3 p-3",
            // Opening fades the body in; a hidden query stays dimmed instead.
            query.hide ? "opacity-60" : "easel-fade",
          )}
        >
          <QueryAsk
            query={query}
            datasourceUid={datasourceUid}
            apply={(expr) => {
              // Stay in the builder when it can show the answer; otherwise show it as code.
              const parsed = query.mode === "builder" ? parsePromQL(expr) : null;
              if (parsed) onChange(withBuilder(query, { ...parsed, mode: "builder" }));
              else onChange({ ...query, mode: "code", expr });
            }}
            restore={onChange}
          />
          {query.mode === "builder" ? (
            <Builder query={query} datasourceUid={datasourceUid} onChange={onChange} />
          ) : (
            <div className="flex flex-col gap-1">
              <PromQLEditor
                value={query.expr}
                datasourceUid={datasourceUid}
                onChange={(expr) => onChange({ ...query, expr })}
                onRun={onRun}
              />
              <span className="text-[12px] text-[var(--text-tertiary)]">
                Autocomplete suggests functions, metrics and labels. Ctrl or ⌘ + Enter runs it.
              </span>
            </div>
          )}
          <QueryOptions query={query} onChange={onChange} />
          {error ? (
            <p
              role="alert"
              className="break-words rounded-[6px] bg-[var(--color-bg-red)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--color-text-red)]"
            >
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
