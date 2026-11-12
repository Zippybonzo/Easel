"use client";

import { cn } from "@/lib/cn";
import type { GrafanaQuery } from "@/lib/grafana/config";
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
  Code2,
  Copy,
  Database,
  Eye,
  EyeOff,
  Plus,
  Trash2,
  X,
} from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@/ui/menu";
import { Tooltip } from "@/ui/tooltip";
import { type ComboItem, Combobox } from "./combobox";
import { PromQLEditor } from "./promql-editor";
import {
  fetchLabelNames,
  fetchLabelValues,
  fetchMetricMetadata,
  fetchMetricNames,
} from "./use-grafana";

const RANGE_SUGGESTIONS = ["$__rate_interval", "$__interval", "1m", "5m", "15m", "1h", "6h", "1d"];

const withBuilder = (query: GrafanaQuery, patch: Partial<GrafanaQuery>): GrafanaQuery => {
  const next = { ...query, ...patch };
  return { ...next, expr: renderPromQL(next) };
};

const regexEscape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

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
      searchPlaceholder="Search metrics…"
      triggerLabel="Metric"
      icon={<Database size={14} className="shrink-0 text-[var(--text-tertiary)]" />}
      className="w-full sm:w-[300px]"
      width={440}
      allowCustom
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
        className="w-[38%] min-w-[90px] max-w-[180px]"
        width={280}
        allowCustom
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
        className="h-8 shrink-0 px-1.5"
      />
      <Combobox
        value={filter.value}
        placeholder="Value"
        searchPlaceholder={regex ? "Pick values or type a regex…" : "Search values…"}
        triggerLabel="Label value"
        className="min-w-0 flex-1"
        width={320}
        allowCustom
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
    <div className="flex w-full min-w-0 flex-col gap-1.5 rounded-[8px] bg-[var(--bg-secondary)] p-2 sm:w-[236px]">
      <div className="flex min-w-0 items-center gap-1">
        <Tooltip label={def.description}>
          <span className="min-w-0 flex-1 truncate font-mono text-[13px] font-medium">
            {def.label}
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
      {def.kind === "range" ? (
        <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
          <span className="w-[52px] shrink-0">Range</span>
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
        <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
          <span className="w-[52px] shrink-0">{def.paramLabel ?? "Value"}</span>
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
          <div className="flex items-center gap-1 text-[12px] text-[var(--text-secondary)]">
            <Select
              value={op.without ? "without" : "by"}
              onValueChange={(v) => set({ without: v === "without" || undefined })}
              options={[
                { value: "by", label: "By" },
                { value: "without", label: "Without" },
              ]}
              className="h-6 px-1 text-[12px]"
            />
            <span className="text-[var(--text-tertiary)]">labels</span>
          </div>
          <div className="flex flex-wrap gap-1">
            {(op.by ?? []).map((label) => (
              <span
                key={label}
                className="inline-flex h-6 items-center gap-0.5 rounded-[6px] bg-[var(--bg-primary)] pl-1.5 font-mono text-[12px] shadow-[inset_0_0_0_1px_var(--border)]"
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
    </div>
  );
}

const GROUP_ORDER = ["Range functions", "Aggregations", "Functions", "Binary operations"] as const;

function AddOperation({ onAdd }: { onAdd: (id: string) => void }) {
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          type="button"
          className="easel-hover flex h-8 items-center gap-1.5 rounded-[8px] px-2 text-[13px] text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Plus size={14} />
          Operation
        </button>
      </MenuTrigger>
      <MenuContent className="w-[220px]">
        {GROUP_ORDER.map((group) => (
          <MenuSub key={group}>
            <MenuSubTrigger>{group}</MenuSubTrigger>
            <MenuSubContent className="w-[280px]">
              {OPERATIONS.filter((op) => op.group === group).map((op) => (
                <MenuItem key={op.id} description={op.description} onSelect={() => onAdd(op.id)}>
                  <span className="font-mono text-[13px]">{op.label}</span>
                </MenuItem>
              ))}
            </MenuSubContent>
          </MenuSub>
        ))}
      </MenuContent>
    </Menu>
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
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 md:grid-cols-[auto_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-[12px] font-medium text-[var(--text-secondary)]">Metric</span>
          <MetricPicker query={query} datasourceUid={datasourceUid} onChange={onChange} />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-[12px] font-medium text-[var(--text-secondary)]">
            Label filters
          </span>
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
            className="easel-hover flex h-8 w-fit items-center gap-1.5 rounded-[8px] px-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus size={14} />
            Filter
          </button>
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-[12px] font-medium text-[var(--text-secondary)]">Operations</span>
        <div className="flex flex-wrap items-start gap-2">
          {query.ops.map((op, index) => {
            const def = opDef(op.id);
            return def ? (
              <OperationCard
                key={`${op.id}-${index}`}
                op={op}
                def={def}
                index={index}
                query={query}
                datasourceUid={datasourceUid}
                onChange={onChange}
              />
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
      <div className="min-w-0 rounded-[8px] bg-[var(--bg-secondary)] px-2.5 py-1.5">
        <code className="block break-all font-mono text-[12px] leading-5 text-[var(--text-secondary)]">
          {query.expr || "Pick a metric to start a query"}
        </code>
      </div>
    </div>
  );
}

/** One query: the builder or a PromQL editor, its legend format, and its controls. */
export function QueryRow({
  query,
  datasourceUid,
  error,
  canRemove,
  onChange,
  onRemove,
  onDuplicate,
  onRun,
}: {
  query: GrafanaQuery;
  datasourceUid: string;
  error?: string;
  canRemove: boolean;
  onChange: (next: GrafanaQuery) => void;
  onRemove: () => void;
  onDuplicate: () => void;
  onRun: () => void;
}) {
  const confirm = useConfirm();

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
        "flex flex-col gap-3 rounded-[10px] p-3 shadow-[inset_0_0_0_1px_var(--border)]",
        query.hide && "opacity-60",
      )}
      aria-label={`Query ${query.refId}`}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="flex h-6 min-w-6 items-center justify-center rounded-[6px] bg-[var(--accent-bg)] px-1.5 font-mono text-[12px] font-semibold text-[var(--accent)]">
          {query.refId}
        </span>
        <div
          role="radiogroup"
          aria-label="Query mode"
          className="flex rounded-[8px] bg-[var(--bg-secondary)] p-0.5"
        >
          {(["builder", "code"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={query.mode === mode}
              onClick={() => void setMode(mode)}
              className={cn(
                "flex h-6 items-center gap-1 rounded-[6px] px-2 text-[12px] font-medium",
                query.mode === mode
                  ? "bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
              )}
            >
              {mode === "code" ? <Code2 size={12} /> : null}
              {mode === "builder" ? "Builder" : "Code"}
            </button>
          ))}
        </div>
        <label className="ml-auto flex min-w-0 items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
          <span className="shrink-0">Legend</span>
          <Input
            value={query.legend}
            placeholder="Auto, or {{instance}}"
            onChange={(e) => onChange({ ...query, legend: e.target.value })}
            onKeyDown={(e) => e.stopPropagation()}
            className="h-7 w-[150px] font-mono text-[12px]"
          />
        </label>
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
              onClick={onDuplicate}
              className={iconButtonSmClass}
            >
              <Copy size={14} />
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
      </div>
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
      {error ? (
        <p
          role="alert"
          className="break-words rounded-[8px] bg-[var(--color-bg-red)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--color-text-red)]"
        >
          {error}
        </p>
      ) : null}
    </section>
  );
}
