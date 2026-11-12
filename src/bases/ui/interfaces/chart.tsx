"use client";

import { chartPalette } from "@/lib/colors";
import { compactNumber } from "@/lib/compact-number";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export type Point = { label: string; value: number; color?: string };

const tick = { fontSize: 11, fill: "var(--text-tertiary)" } as const;
const axis = { stroke: "var(--border)" } as const;
const tooltipStyle = {
  contentStyle: {
    background: "var(--bg-tooltip)",
    border: "none",
    borderRadius: 8,
    boxShadow: "var(--shadow-popover)",
    padding: "5px 8px",
    color: "rgba(255,255,255,0.9)",
    fontSize: 12,
    lineHeight: "16px",
  },
  itemStyle: { color: "rgba(255,255,255,0.9)", padding: 0 },
  labelStyle: { color: "rgba(255,255,255,0.6)" },
} as const;

/** Loaded on demand so recharts stays out of the base screen's first bundle. */
export default function InterfaceChart({
  kind,
  points,
}: { kind: "bar" | "line" | "area" | "pie" | "donut"; points: Point[] }) {
  const fmt = (v: number) =>
    Math.abs(v) >= 10000
      ? compactNumber(v)
      : v.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (!points.length)
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-[var(--text-tertiary)]">
        No data to chart yet
      </div>
    );
  if (kind === "pie" || kind === "donut")
    return (
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={points}
            dataKey="value"
            nameKey="label"
            innerRadius={kind === "donut" ? "55%" : 0}
            outerRadius="85%"
            paddingAngle={1}
            isAnimationActive={false}
          >
            {points.map((p, i) => (
              <Cell
                key={p.label}
                fill={p.color ?? chartPalette[i % chartPalette.length]}
                stroke="var(--bg-primary)"
              />
            ))}
          </Pie>
          <Tooltip {...tooltipStyle} formatter={(v: number) => fmt(v)} />
        </PieChart>
      </ResponsiveContainer>
    );
  // recharts reads its direct children, so the axes are repeated rather than wrapped.
  const axes = [
    <CartesianGrid key="grid" vertical={false} stroke="var(--border)" />,
    <XAxis
      key="x"
      dataKey="label"
      tick={tick}
      axisLine={axis}
      tickLine={false}
      interval="preserveStartEnd"
    />,
    <YAxis key="y" tick={tick} axisLine={false} tickLine={false} tickFormatter={fmt} width={48} />,
    <Tooltip
      key="tip"
      {...tooltipStyle}
      formatter={(v: number) => fmt(v)}
      cursor={kind === "bar" ? { fill: "var(--bg-hover)" } : { stroke: "var(--border-strong)" }}
    />,
  ];
  return (
    <ResponsiveContainer width="100%" height="100%">
      {kind === "line" ? (
        <LineChart data={points}>
          {axes}
          <Line
            dataKey="value"
            stroke={chartPalette[0]}
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
        </LineChart>
      ) : kind === "area" ? (
        <AreaChart data={points}>
          {axes}
          <Area
            dataKey="value"
            stroke={chartPalette[0]}
            fill={chartPalette[0]}
            fillOpacity={0.15}
            strokeWidth={2}
            isAnimationActive={false}
          />
        </AreaChart>
      ) : (
        <BarChart data={points}>
          {axes}
          <Bar dataKey="value" radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {points.map((p, i) => (
              <Cell key={p.label} fill={p.color ?? chartPalette[i % chartPalette.length]} />
            ))}
          </Bar>
        </BarChart>
      )}
    </ResponsiveContainer>
  );
}
