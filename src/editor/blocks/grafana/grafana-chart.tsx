"use client";

import { cn } from "@/lib/cn";
import { chartPalette } from "@/lib/colors";
import {
  type GrafanaConfig,
  type Series,
  colorForValue,
  formatValue,
  reduceSeries,
  thresholdHex,
} from "@/lib/grafana/config";
import { memo, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  type TooltipProps,
  XAxis,
  YAxis,
} from "recharts";

const tick = { fontSize: 11, fill: "var(--text-tertiary)" } as const;

const seriesColor = (index: number) => chartPalette[index % chartPalette.length]!;

function timeFormatter(spanMs: number) {
  const opts: Intl.DateTimeFormatOptions =
    spanMs <= 26 * 3_600_000
      ? { hour: "2-digit", minute: "2-digit" }
      : spanMs <= 8 * 86_400_000
        ? { weekday: "short", hour: "2-digit", minute: "2-digit" }
        : { month: "short", day: "numeric" };
  const fmt = new Intl.DateTimeFormat(undefined, opts);
  return (t: number) => fmt.format(new Date(t));
}

const fullTime = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

type Prepared = { key: string; name: string; color: string; series: Series };

function prepare(series: Series[]): Prepared[] {
  return series.map((s, i) => ({ key: `s${i}`, name: s.name, color: seriesColor(i), series: s }));
}

function toRows(items: Prepared[]) {
  const rows = new Map<number, Record<string, number | null>>();
  for (const item of items)
    for (const [t, v] of item.series.points) {
      let row = rows.get(t);
      if (!row) {
        row = { t };
        rows.set(t, row);
      }
      row[item.key] = v;
    }
  return [...rows.values()].sort((a, b) => (a.t as number) - (b.t as number));
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full min-h-[60px] items-center justify-center px-3 text-center text-[13px] text-[var(--text-tertiary)]">
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Legend

function Legend({
  items,
  hidden,
  onToggle,
  position,
  values,
  config,
}: {
  items: Prepared[];
  hidden: Set<string>;
  onToggle: (key: string, additive: boolean) => void;
  position: "bottom" | "right";
  values: Map<string, number | null>;
  config: GrafanaConfig;
}) {
  return (
    <ul
      className={cn(
        "easel-scroll flex min-w-0 gap-x-3 gap-y-0.5 overflow-y-auto text-[12px] leading-[18px]",
        position === "right"
          ? "w-[clamp(140px,32%,260px)] shrink-0 flex-col py-1 pl-2"
          : "max-h-[30%] min-h-[20px] shrink-0 flex-wrap px-1 pt-1.5",
      )}
      aria-label="Legend"
    >
      {items.map((item) => {
        const off = hidden.has(item.key);
        return (
          <li key={item.key} className="min-w-0 max-w-full">
            <button
              type="button"
              title={`${item.name}\nClick to show only this series; Ctrl or ⌘ click to toggle it.`}
              onClick={(e) => onToggle(item.key, e.ctrlKey || e.metaKey || e.shiftKey)}
              className={cn(
                "easel-hover flex w-full min-w-0 items-center gap-1.5 rounded-[4px] px-1 text-left hover:bg-[var(--bg-hover)]",
                off && "opacity-45",
              )}
            >
              <span
                aria-hidden
                className="h-[3px] w-3 shrink-0 rounded-full"
                style={{ background: item.color }}
              />
              <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">
                {item.name}
              </span>
              {position === "right" ? (
                <span className="shrink-0 tabular-nums text-[var(--text-primary)]">
                  {formatValue(values.get(item.key) ?? null, config.unit, config.decimals)}
                </span>
              ) : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function useLegendToggle(keys: string[]) {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const toggle = (key: string, additive: boolean) => {
    setHidden((prev) => {
      if (additive) {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }
      // Grafana's behaviour: click isolates a series, clicking it again shows everything.
      const isolated = prev.size === keys.length - 1 && !prev.has(key);
      return isolated ? new Set() : new Set(keys.filter((k) => k !== key));
    });
  };
  return [hidden, toggle] as const;
}

// ---------------------------------------------------------------------------------------------
// Time series and bars over time

function SeriesTooltip({
  active,
  payload,
  label,
  config,
}: TooltipProps<number, string> & { config: GrafanaConfig }) {
  if (!active || !payload?.length) return null;
  const rows = [...payload]
    .filter((p) => p.value !== null && p.value !== undefined)
    .sort((a, b) => Number(b.value) - Number(a.value));
  const shown = rows.slice(0, 10);
  return (
    <div className="max-w-[min(420px,80vw)] rounded-[8px] bg-[var(--bg-tooltip)] px-2 py-1.5 text-[12px] leading-4 text-white/90 shadow-[var(--shadow-popover)]">
      <div className="mb-1 text-white/60">{fullTime.format(new Date(Number(label)))}</div>
      {shown.map((p) => (
        <div key={String(p.dataKey)} className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden
            className="h-2 w-2 shrink-0 rounded-[2px]"
            style={{ background: p.color }}
          />
          <span className="min-w-0 flex-1 truncate">{p.name}</span>
          <span className="ml-3 shrink-0 tabular-nums">
            {formatValue(Number(p.value), config.unit, config.decimals)}
          </span>
        </div>
      ))}
      {rows.length > shown.length ? (
        <div className="mt-0.5 text-white/60">and {rows.length - shown.length} more</div>
      ) : null}
    </div>
  );
}

function TimeChart({
  config,
  items,
  width,
  window,
}: {
  config: GrafanaConfig;
  items: Prepared[];
  width: number;
  window: { from: number; to: number };
}) {
  const [hidden, toggle] = useLegendToggle(items.map((i) => i.key));
  const rows = useMemo(() => toRows(items), [items]);
  const values = useMemo(
    () => new Map(items.map((i) => [i.key, reduceSeries(i.series.points, "last")])),
    [items],
  );
  const span = window.to - window.from;
  const formatTime = useMemo(() => timeFormatter(span), [span]);
  const narrow = width < 360;
  const legend =
    config.legend === "hidden" || items.length === 0
      ? null
      : config.legend === "right" || (config.legend === "auto" && width >= 720 && items.length > 4)
        ? width >= 420
          ? "right"
          : "bottom"
        : "bottom";

  const yWidth = useMemo(() => {
    let longest = 0;
    for (const row of rows)
      for (const item of items) {
        const v = row[item.key];
        if (typeof v === "number")
          longest = Math.max(longest, formatValue(v, config.unit, config.decimals).length);
      }
    return Math.min(84, Math.max(32, longest * 6.4 + 6));
  }, [rows, items, config.unit, config.decimals]);

  const stack = config.lineStyle === "stacked" ? "stack" : undefined;
  const domain: [number | "auto", number | "auto"] = [config.min ?? "auto", config.max ?? "auto"];
  const visible = items.filter((i) => !hidden.has(i.key));

  const axes = [
    <CartesianGrid key="grid" vertical={false} stroke="var(--border)" />,
    <XAxis
      key="x"
      dataKey="t"
      type="number"
      scale="time"
      domain={[window.from, window.to]}
      tickFormatter={formatTime}
      tick={tick}
      axisLine={{ stroke: "var(--border)" }}
      tickLine={false}
      minTickGap={narrow ? 28 : 48}
      height={22}
    />,
    <YAxis
      key="y"
      tick={tick}
      axisLine={false}
      tickLine={false}
      width={yWidth}
      domain={domain}
      allowDataOverflow={config.min !== null || config.max !== null}
      tickFormatter={(v: number) => formatValue(v, config.unit, config.decimals)}
      tickCount={narrow ? 4 : 5}
    />,
    <Tooltip
      key="tip"
      content={<SeriesTooltip config={config} />}
      cursor={
        config.viz === "bars" ? { fill: "var(--bg-hover)" } : { stroke: "var(--border-strong)" }
      }
      isAnimationActive={false}
      wrapperStyle={{ zIndex: 5 }}
    />,
  ];

  const margin = { top: 6, right: 8, bottom: 0, left: 0 };
  const chart =
    config.viz === "bars" ? (
      <BarChart data={rows} margin={margin} barCategoryGap={1}>
        {axes}
        {visible.map((i) => (
          <Bar
            key={i.key}
            dataKey={i.key}
            name={i.name}
            fill={i.color}
            stackId={stack}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    ) : config.lineStyle === "line" ? (
      <LineChart data={rows} margin={margin}>
        {axes}
        {visible.map((i) => (
          <Line
            key={i.key}
            dataKey={i.key}
            name={i.name}
            stroke={i.color}
            strokeWidth={1.5}
            dot={false}
            activeDot={{ r: 3 }}
            connectNulls={false}
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    ) : (
      <AreaChart data={rows} margin={margin}>
        {axes}
        {visible.map((i) => (
          <Area
            key={i.key}
            dataKey={i.key}
            name={i.name}
            stroke={i.color}
            fill={i.color}
            fillOpacity={stack ? 0.55 : 0.14}
            strokeWidth={1.5}
            stackId={stack}
            dot={false}
            activeDot={{ r: 3 }}
            isAnimationActive={false}
          />
        ))}
      </AreaChart>
    );

  return (
    <div className={cn("flex h-full min-h-0 w-full", legend === "right" ? "flex-row" : "flex-col")}>
      <div className="min-h-0 min-w-0 flex-1">
        <ResponsiveContainer width="100%" height="100%" minHeight={60}>
          {chart}
        </ResponsiveContainer>
      </div>
      {legend ? (
        <Legend
          items={items}
          hidden={hidden}
          onToggle={toggle}
          position={legend}
          values={values}
          config={config}
        />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Single values

function Sparkline({ points, color }: { points: Series["points"]; color: string }) {
  const data = points.map(([t, v]) => ({ t, v }));
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
        <YAxis hide domain={["dataMin", "dataMax"]} />
        <Area
          dataKey="v"
          stroke={color}
          strokeOpacity={0.6}
          fill={color}
          fillOpacity={0.12}
          strokeWidth={1.25}
          dot={false}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

/** Tiles wrap into as many columns as fit, so the block reads well in a narrow column. */
const tileGrid = (count: number, width: number) => {
  const minTile = width < 360 ? 120 : 150;
  const columns = Math.max(1, Math.min(count, Math.floor(width / minTile) || 1));
  return { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` };
};

function StatPanel({
  config,
  items,
  width,
}: { config: GrafanaConfig; items: Prepared[]; width: number }) {
  const multi = items.length > 1;
  return (
    <div
      className="grid h-full gap-1.5"
      style={{ ...tileGrid(items.length, width), gridAutoRows: "minmax(0, 1fr)" }}
    >
      {items.map((item) => {
        const value = reduceSeries(item.series.points, config.reducer);
        const color = colorForValue(value, config.baseColor, config.thresholds);
        return (
          <div
            key={item.key}
            className="relative flex min-h-[64px] flex-col overflow-hidden rounded-[8px] bg-[var(--bg-secondary)] px-3 py-2"
            style={{ containerType: "size" }}
          >
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[55%]">
              <Sparkline points={item.series.points} color={color} />
            </div>
            {multi ? (
              <div
                className="relative truncate text-[12px] text-[var(--text-secondary)]"
                title={item.name}
              >
                {item.name}
              </div>
            ) : null}
            <div
              className="relative flex flex-1 items-center font-semibold tabular-nums leading-none tracking-[-0.01em]"
              style={{ color, fontSize: "clamp(16px, min(18cqw, 42cqh), 64px)" }}
            >
              <span className="truncate">{formatValue(value, config.unit, config.decimals)}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function arcPath(cx: number, cy: number, r: number, start: number, end: number) {
  const p = (a: number) => [cx + r * Math.cos(a), cy + r * Math.sin(a)] as const;
  const [x1, y1] = p(start);
  const [x2, y2] = p(end);
  const large = end - start > Math.PI ? 1 : 0;
  return `M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2}`;
}

function bounds(config: GrafanaConfig, values: (number | null)[]) {
  const finite = values.filter((v): v is number => v !== null && Number.isFinite(v));
  const unitMax = config.unit === "percent" ? 100 : config.unit === "percentunit" ? 1 : null;
  const min = config.min ?? 0;
  const max = config.max ?? unitMax ?? Math.max(min + 1, ...finite.map((v) => v * 1.1));
  return { min, max: max > min ? max : min + 1 };
}

function Gauge({
  value,
  name,
  min,
  max,
  config,
}: {
  value: number | null;
  name: string | null;
  min: number;
  max: number;
  config: GrafanaConfig;
}) {
  const START = Math.PI * 0.8;
  const END = Math.PI * 2.2;
  const angle = (v: number) =>
    START + ((Math.min(max, Math.max(min, v)) - min) / (max - min)) * (END - START);
  const color = colorForValue(value, config.baseColor, config.thresholds);
  const steps = [...config.thresholds].sort((a, b) => a.value - b.value);
  const bands = [
    { from: min, color: thresholdHex[config.baseColor] },
    ...steps.map((s) => ({ from: s.value, color: thresholdHex[s.color] })),
  ].filter((b) => b.from < max);
  return (
    <div
      className="flex h-full min-h-0 flex-col items-center justify-center"
      style={{ containerType: "size" }}
    >
      {name ? (
        <div
          className="max-w-full truncate px-1 text-[12px] text-[var(--text-secondary)]"
          title={name}
        >
          {name}
        </div>
      ) : null}
      <svg
        viewBox="0 0 200 150"
        className="h-full max-h-full w-full min-h-0"
        role="img"
        aria-label={`${name ?? "Value"}: ${formatValue(value, config.unit, config.decimals)}`}
      >
        {bands.map((band, i) => (
          <path
            key={`${band.from}-${band.color}`}
            d={arcPath(100, 92, 86, angle(band.from), angle(bands[i + 1]?.from ?? max))}
            stroke={band.color}
            strokeWidth={4}
            fill="none"
          />
        ))}
        <path
          d={arcPath(100, 92, 72, START, END)}
          stroke="var(--bg-active)"
          strokeWidth={16}
          fill="none"
          strokeLinecap="round"
        />
        {value !== null ? (
          <path
            d={arcPath(100, 92, 72, START, Math.max(START + 0.001, angle(value)))}
            stroke={color}
            strokeWidth={16}
            fill="none"
            strokeLinecap="round"
          />
        ) : null}
        <text
          x={100}
          y={100}
          textAnchor="middle"
          fontSize={formatValue(value, config.unit, config.decimals).length > 8 ? 20 : 28}
          fontWeight={600}
          fill={color}
          style={{ fontVariantNumeric: "tabular-nums" }}
        >
          {formatValue(value, config.unit, config.decimals)}
        </text>
      </svg>
    </div>
  );
}

function GaugePanel({
  config,
  items,
  width,
}: { config: GrafanaConfig; items: Prepared[]; width: number }) {
  const values = items.map((i) => reduceSeries(i.series.points, config.reducer));
  const { min, max } = bounds(config, values);
  return (
    <div
      className="grid h-full gap-2"
      style={{ ...tileGrid(items.length, width), gridAutoRows: "minmax(0, 1fr)" }}
    >
      {items.map((item, i) => (
        <Gauge
          key={item.key}
          value={values[i] ?? null}
          name={items.length > 1 ? item.name : null}
          min={min}
          max={max}
          config={config}
        />
      ))}
    </div>
  );
}

function BarGaugePanel({
  config,
  items,
  width,
}: { config: GrafanaConfig; items: Prepared[]; width: number }) {
  const values = items.map((i) => reduceSeries(i.series.points, config.reducer));
  const { min, max } = bounds(config, values);
  const stacked = width < 420;
  return (
    <div className="easel-scroll flex h-full flex-col justify-center gap-2 overflow-y-auto py-1">
      {items.map((item, i) => {
        const value = values[i] ?? null;
        const color = colorForValue(value, config.baseColor, config.thresholds);
        const pct =
          value === null ? 0 : ((Math.min(max, Math.max(min, value)) - min) / (max - min)) * 100;
        return (
          <div
            key={item.key}
            className={cn("flex min-w-0 gap-x-3 gap-y-0.5", stacked ? "flex-col" : "items-center")}
          >
            <div
              className={cn(
                "truncate text-[12px] text-[var(--text-secondary)]",
                !stacked && "w-[30%] shrink-0 text-right",
              )}
              title={item.name}
            >
              {item.name}
            </div>
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <div className="h-[18px] min-w-0 flex-1 overflow-hidden rounded-[4px] bg-[var(--bg-active)]">
                <div
                  className="h-full rounded-[4px]"
                  style={{ width: `${pct}%`, background: color }}
                />
              </div>
              <span
                className="w-[72px] shrink-0 text-right text-[13px] font-medium tabular-nums"
                style={{ color }}
              >
                {formatValue(value, config.unit, config.decimals)}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function TablePanel({
  config,
  items,
  width,
}: { config: GrafanaConfig; items: Prepared[]; width: number }) {
  const compact = width < 480;
  const columns: { label: string; reducer: GrafanaConfig["reducer"] }[] = compact
    ? [{ label: "Value", reducer: config.reducer }]
    : [
        { label: "Last", reducer: "last" },
        { label: "Min", reducer: "min" },
        { label: "Max", reducer: "max" },
        { label: "Mean", reducer: "mean" },
      ];
  return (
    <div className="easel-scroll h-full overflow-auto">
      <table className="w-full border-collapse text-[13px]">
        <thead className="sticky top-0 bg-[var(--bg-primary)]">
          <tr className="text-left text-[12px] text-[var(--text-tertiary)]">
            <th className="border-b border-[var(--border)] px-2 py-1 font-medium">Series</th>
            {columns.map((c) => (
              <th
                key={c.label}
                className="border-b border-[var(--border)] px-2 py-1 text-right font-medium"
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.key} className="hover:bg-[var(--bg-hover)]">
              <td className="max-w-0 border-b border-[var(--border)] px-2 py-1">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span
                    aria-hidden
                    className="h-2 w-2 shrink-0 rounded-[2px]"
                    style={{ background: item.color }}
                  />
                  <span className="truncate" title={item.name}>
                    {item.name}
                  </span>
                </span>
              </td>
              {columns.map((c) => {
                const v = reduceSeries(item.series.points, c.reducer);
                return (
                  <td
                    key={c.label}
                    className="whitespace-nowrap border-b border-[var(--border)] px-2 py-1 text-right tabular-nums"
                    style={{ color: colorForValue(v, config.baseColor, config.thresholds) }}
                  >
                    {formatValue(v, config.unit, config.decimals)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Loaded on demand, so recharts only downloads for pages with a Grafana block. Memoised:
 * recharts redraws every point on render, so nothing outside the data should trigger one.
 */
function GrafanaChart({
  config,
  series,
  width,
  window,
}: {
  config: GrafanaConfig;
  series: Series[];
  width: number;
  window: { from: number; to: number };
}) {
  const items = useMemo(() => prepare(series), [series]);
  if (!items.length || items.every((i) => !i.series.points.length))
    return <Empty>No data in this time range</Empty>;
  switch (config.viz) {
    case "stat":
      return <StatPanel config={config} items={items} width={width} />;
    case "gauge":
      return <GaugePanel config={config} items={items} width={width} />;
    case "bargauge":
      return <BarGaugePanel config={config} items={items} width={width} />;
    case "table":
      return <TablePanel config={config} items={items} width={width} />;
    default:
      return <TimeChart config={config} items={items} width={width} window={window} />;
  }
}

export default memo(GrafanaChart);
