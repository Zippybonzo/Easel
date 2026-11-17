"use client";

import { cn } from "@/lib/cn";
import {
  type GrafanaConfig,
  type GrafanaViz,
  type LineStyle,
  REDUCERS,
  THRESHOLD_COLORS,
  type ThresholdColor,
  UNITS,
  VIZ_LABELS,
  thresholdHex,
} from "@/lib/grafana/config";
import { iconButtonSmClass } from "@/ui/button";
import {
  ArrowLeft,
  BarChart3,
  BarChartHorizontal,
  ChevronRight,
  Gauge,
  Hash,
  LineChart,
  Plus,
  Search,
  Table2,
  X,
} from "@/ui/icons";
import { Input, Select, Switch, Textarea } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { type ReactNode, createContext, useContext, useState } from "react";

export const VIZ_ICONS: Record<GrafanaViz, (size: number) => ReactNode> = {
  timeseries: (s) => <LineChart size={s} />,
  bars: (s) => <BarChart3 size={s} />,
  stat: (s) => <Hash size={s} />,
  gauge: (s) => <Gauge size={s} />,
  bargauge: (s) => <BarChartHorizontal size={s} />,
  table: (s) => <Table2 size={s} />,
};

const VIZ_HELP: Record<GrafanaViz, string> = {
  timeseries: "Lines or areas over time. The default for most metrics.",
  bars: "Bars over time, grouped or stacked.",
  stat: "One big number per series, with a sparkline behind it.",
  gauge: "A dial for a value against its range and thresholds.",
  bargauge: "A horizontal bar per series, coloured by thresholds.",
  table: "Each series with its last, min, max and mean.",
};

/** The text the option search matches against; empty when nothing is searched. */
const SearchContext = createContext("");

const matches = (search: string, ...words: string[]) =>
  !search || words.some((w) => w.toLowerCase().includes(search.toLowerCase()));

function Section({
  title,
  keywords,
  children,
  defaultOpen = true,
}: {
  title: string;
  /** Every field label in the section, so a search can find it. */
  keywords: string[];
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const search = useContext(SearchContext);
  const [open, setOpen] = useState(defaultOpen);
  if (!matches(search, title, ...keywords)) return null;
  // A search opens every section with a match, so the fields it found are on screen.
  const shown = open || !!search;
  return (
    <section className="border-b border-[var(--border)] last:border-b-0">
      <button
        type="button"
        aria-expanded={shown}
        onClick={() => setOpen((o) => !o)}
        className="easel-hover flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-[13px] font-semibold hover:bg-[var(--bg-hover)]"
      >
        {title}
        <ChevronRight
          size={14}
          className="easel-chevron text-[var(--text-tertiary)]"
          data-open={shown}
          aria-hidden
        />
      </button>
      {/* Eases open and shut; a shut section's fields are out of the tab order. */}
      <div className="easel-collapse-rows" data-open={shown} inert={!shown}>
        <div className="min-h-0 overflow-hidden">
          <div className="flex flex-col gap-4 px-4 pb-4">{children}</div>
        </div>
      </div>
    </section>
  );
}

/** A label above its control, as in Grafana's option pane. */
function Field({
  label,
  description,
  aside,
  children,
}: {
  label: string;
  description?: string;
  /** Something on the label's line, at its right end (a switch, a link). */
  aside?: ReactNode;
  children?: ReactNode;
}) {
  const search = useContext(SearchContext);
  if (!matches(search, label, description ?? "")) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium">{label}</span>
        {aside}
      </div>
      {description ? (
        <p className="-mt-1 text-[12px] leading-4 text-[var(--text-tertiary)]">{description}</p>
      ) : null}
      {children}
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
      className="easel-segmented flex h-8 w-full rounded-[6px] bg-[var(--bg-secondary)] p-0.5 shadow-[inset_0_0_0_1px_var(--border)]"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          data-active={value === o.value || undefined}
          onClick={() => onChange(o.value)}
          className="flex-1 rounded-[4px] px-2 text-[12px] font-medium text-[var(--text-secondary)]"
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
  className,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  placeholder?: string;
  label: string;
  className?: string;
}) {
  const [draft, setDraft] = useState(value === null ? "" : String(value));
  return (
    <Input
      aria-label={label}
      inputMode="decimal"
      value={draft}
      placeholder={placeholder}
      className={cn("tabular-nums", className)}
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

const fieldSelect =
  "h-8 w-full justify-between rounded-[6px] bg-[var(--bg-input)] shadow-[inset_0_0_0_1px_var(--border)]";

function ColorDot({
  value,
  onChange,
}: { value: ThresholdColor; onChange: (c: ThresholdColor) => void }) {
  return (
    <Popover modal>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Colour: ${value}`}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)]"
        >
          <span className="h-4 w-4 rounded-full" style={{ background: thresholdHex[value] }} />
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
              "flex h-7 w-7 items-center justify-center rounded-[6px] hover:bg-[var(--bg-hover)]",
              c === value && "bg-[var(--bg-active)]",
            )}
          >
            <span className="h-4 w-4 rounded-full" style={{ background: thresholdHex[c] }} />
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

function VizPicker({
  value,
  onPick,
  onBack,
}: {
  value: GrafanaViz;
  onPick: (viz: GrafanaViz) => void;
  onBack: () => void;
}) {
  const [query, setQuery] = useState("");
  const list = (Object.keys(VIZ_LABELS) as GrafanaViz[]).filter((v) =>
    matches(query, VIZ_LABELS[v], VIZ_HELP[v]),
  );
  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label="Back to options"
          onClick={onBack}
          className={iconButtonSmClass}
        >
          <ArrowLeft size={14} />
        </button>
        <div className="flex h-8 flex-1 items-center gap-2 rounded-[6px] bg-[var(--bg-input)] px-2 shadow-[inset_0_0_0_1px_var(--border)] focus-within:shadow-[var(--shadow-focus)]">
          <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" />
          <input
            data-bare
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter" && list[0]) onPick(list[0]);
              if (e.key === "Escape") onBack();
            }}
            placeholder="Search visualisations"
            aria-label="Search visualisations"
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-[var(--text-tertiary)]"
          />
        </div>
      </div>
      <div role="radiogroup" aria-label="Visualisation" className="flex flex-col gap-1.5">
        {list.map((viz) => (
          <button
            key={viz}
            type="button"
            role="radio"
            aria-checked={value === viz}
            onClick={() => onPick(viz)}
            className={cn(
              "easel-hover flex items-center gap-3 rounded-[8px] p-2.5 text-left shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)]",
              value === viz && "bg-[var(--accent-bg)] shadow-[inset_0_0_0_1px_var(--accent)]",
            )}
          >
            <span
              className={cn(
                "flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] bg-[var(--bg-secondary)] text-[var(--text-secondary)]",
                value === viz && "text-[var(--accent)]",
              )}
            >
              {VIZ_ICONS[viz](20)}
            </span>
            <span className="min-w-0">
              <span className="block text-[13px] font-semibold">{VIZ_LABELS[viz]}</span>
              <span className="block text-[12px] leading-4 text-[var(--text-secondary)]">
                {VIZ_HELP[viz]}
              </span>
            </span>
          </button>
        ))}
        {!list.length ? (
          <p className="px-1 py-2 text-[13px] text-[var(--text-tertiary)]">
            No visualisations match
          </p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The chart's options, laid out like Grafana's option pane: the visualisation with a way to
 * change it, a search across every option, then collapsible sections.
 */
export function OptionsPane({
  config,
  set,
}: {
  config: GrafanaConfig;
  set: (patch: Partial<GrafanaConfig>) => void;
}) {
  const [picking, setPicking] = useState(false);
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const timeBased = config.viz === "timeseries" || config.viz === "bars";

  if (picking)
    return (
      <VizPicker
        value={config.viz}
        onBack={() => setPicking(false)}
        onPick={(viz) => {
          set({ viz });
          setPicking(false);
        }}
      />
    );

  return (
    <div className="flex min-h-full flex-col">
      <div className="sticky top-0 z-[1] flex items-center gap-2 border-b border-[var(--border)] bg-[var(--bg-primary)] px-3 py-2.5">
        {searching ? (
          <div className="flex h-8 flex-1 items-center gap-2 rounded-[6px] bg-[var(--bg-input)] px-2 shadow-[inset_0_0_0_1px_var(--border)] focus-within:shadow-[var(--shadow-focus)]">
            <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" />
            <input
              data-bare
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Escape") {
                  setSearch("");
                  setSearching(false);
                }
              }}
              placeholder="Search options"
              aria-label="Search options"
              className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-[var(--text-tertiary)]"
            />
            <button
              type="button"
              aria-label="Close search"
              className="text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
              onClick={() => {
                setSearch("");
                setSearching(false);
              }}
            >
              <X size={14} />
            </button>
          </div>
        ) : (
          <>
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-[var(--accent-bg)] text-[var(--accent)]">
              {VIZ_ICONS[config.viz](16)}
            </span>
            <span className="min-w-0 truncate text-[14px] font-semibold">
              {VIZ_LABELS[config.viz]}
            </span>
            <button
              type="button"
              onClick={() => setPicking(true)}
              className="rounded-[4px] px-1.5 py-0.5 text-[13px] font-medium text-[var(--accent)] hover:bg-[var(--accent-bg)]"
            >
              Change
            </button>
            <span className="flex-1" />
            <button
              type="button"
              aria-label="Search options"
              onClick={() => setSearching(true)}
              className="flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)]"
            >
              <Search size={15} />
            </button>
          </>
        )}
      </div>

      <SearchContext.Provider value={search.trim()}>
        <Section title="Chart options" keywords={["Title", "Description"]}>
          <Field label="Title">
            <Input
              value={config.title}
              placeholder="Untitled chart"
              onChange={(e) => set({ title: e.target.value })}
              onKeyDown={(e) => e.stopPropagation()}
            />
          </Field>
          <Field label="Description">
            <Textarea
              value={config.description}
              rows={2}
              placeholder="Shown when someone hovers the ⓘ beside the title"
              onChange={(e) => set({ description: e.target.value })}
              onKeyDown={(e) => e.stopPropagation()}
              className="resize-none text-[13px]"
            />
          </Field>
        </Section>

        {timeBased ? (
          <Section
            title={config.viz === "bars" ? "Bar chart" : "Graph styles"}
            keywords={["Style", "Stack"]}
          >
            <Field label="Style">
              <Segmented<LineStyle>
                label="Style"
                value={
                  config.viz === "bars" && config.lineStyle === "area" ? "line" : config.lineStyle
                }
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
            </Field>
          </Section>
        ) : null}

        {timeBased ? (
          <Section title="Legend" keywords={["Visibility", "Placement"]}>
            <Field
              label="Visibility"
              aside={
                <Switch
                  checked={config.legend !== "hidden"}
                  onCheckedChange={(on) => set({ legend: on ? "auto" : "hidden" })}
                />
              }
            />
            {config.legend !== "hidden" ? (
              <Field
                label="Placement"
                description="Auto puts it on the right when the chart is wide and has many series."
              >
                <Segmented<"auto" | "bottom" | "right">
                  label="Legend placement"
                  value={config.legend as "auto" | "bottom" | "right"}
                  onChange={(legend) => set({ legend })}
                  options={[
                    { value: "auto", label: "Auto" },
                    { value: "bottom", label: "Bottom" },
                    { value: "right", label: "Right" },
                  ]}
                />
              </Field>
            ) : null}
          </Section>
        ) : (
          <Section title="Value options" keywords={["Calculation"]}>
            <Field
              label="Calculation"
              description={
                config.viz === "table"
                  ? "The value shown when the block is too narrow for every column."
                  : "How each series becomes one value."
              }
            >
              <Select
                value={config.reducer}
                onValueChange={(reducer) => set({ reducer: reducer as GrafanaConfig["reducer"] })}
                options={REDUCERS}
                className={fieldSelect}
              />
            </Field>
          </Section>
        )}

        <Section title="Standard options" keywords={["Unit", "Min", "Max", "Decimals"]}>
          <Field label="Unit">
            <Select
              value={config.unit}
              onValueChange={(unit) => set({ unit: unit as GrafanaConfig["unit"] })}
              options={UNITS.map((u) => ({ value: u.id, label: u.label }))}
              className={fieldSelect}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Min">
              <OptionalNumber label="Min" value={config.min} onChange={(min) => set({ min })} />
            </Field>
            <Field label="Max">
              <OptionalNumber label="Max" value={config.max} onChange={(max) => set({ max })} />
            </Field>
          </div>
          <Field label="Decimals">
            <OptionalNumber
              label="Decimals"
              value={config.decimals}
              onChange={(decimals) =>
                set({
                  decimals:
                    decimals === null ? null : Math.max(0, Math.min(6, Math.round(decimals))),
                })
              }
            />
          </Field>
        </Section>

        {!timeBased ? (
          <Section title="Thresholds" keywords={["Thresholds", "Base", "Colour", "Color"]}>
            <Field
              label="Thresholds"
              description="Values at or above a step take its colour; below every step, the base."
            >
              <div className="flex flex-col gap-1.5">
                {[...config.thresholds]
                  .map((t, i) => ({ t, i }))
                  .sort((a, b) => b.t.value - a.t.value)
                  .map(({ t, i }) => (
                    <div key={i} className="flex items-center gap-1.5">
                      <ColorDot
                        value={t.color}
                        onChange={(color) =>
                          set({
                            thresholds: config.thresholds.map((x, j) =>
                              j === i ? { ...x, color } : x,
                            ),
                          })
                        }
                      />
                      <OptionalNumber
                        label="Threshold value"
                        value={t.value}
                        placeholder="0"
                        className="flex-1"
                        onChange={(value) =>
                          value !== null &&
                          set({
                            thresholds: config.thresholds.map((x, j) =>
                              j === i ? { ...x, value } : x,
                            ),
                          })
                        }
                      />
                      <button
                        type="button"
                        aria-label="Remove threshold"
                        className={iconButtonSmClass}
                        onClick={() =>
                          set({ thresholds: config.thresholds.filter((_, j) => j !== i) })
                        }
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                <div className="flex items-center gap-1.5">
                  <ColorDot value={config.baseColor} onChange={(baseColor) => set({ baseColor })} />
                  <span className="flex h-8 flex-1 items-center rounded-[6px] px-2 text-[13px] text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border)]">
                    Base
                  </span>
                  <span className="w-6" />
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
                  className="easel-hover flex h-8 items-center justify-center gap-1.5 rounded-[6px] text-[13px] font-medium text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                >
                  <Plus size={14} />
                  Add threshold
                </button>
              </div>
            </Field>
          </Section>
        ) : null}
      </SearchContext.Provider>
    </div>
  );
}
