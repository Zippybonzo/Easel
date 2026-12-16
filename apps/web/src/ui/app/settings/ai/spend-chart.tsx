"use client";

import { formatCredits, formatMicros } from "@/ai/models";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { type SpendPoint as Point, shortDay } from "./usage-report";

/** The bars of the usage report's spend chart: recharts, loaded apart from the report. */

function ChartTooltip({ active, payload }: { active?: boolean; payload?: { payload: Point }[] }) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="rounded-[6px] bg-[var(--bg-tooltip)] px-2 py-[5px] text-[12px] leading-[16px] tabular-nums text-white/90 shadow-[var(--shadow-popover)]">
      <div className="text-white/60">{shortDay(point.day)}</div>
      <div className="font-medium">
        {formatMicros(point.costMicros)} · {formatCredits(point.costMicros)} credits
      </div>
      <div className="text-white/60">
        {point.requests.toLocaleString("en-US")} {point.requests === 1 ? "request" : "requests"}
      </div>
    </div>
  );
}

export function SpendBars({ days, ticks }: { days: Point[]; ticks: string[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={days} margin={{ top: 6, right: 0, bottom: 0, left: 0 }} barCategoryGap="22%">
        <XAxis
          dataKey="day"
          axisLine={false}
          tickLine={false}
          interval="preserveStartEnd"
          ticks={ticks}
          tickFormatter={shortDay}
          tick={{ fontSize: 11, fill: "var(--text-tertiary)" }}
        />
        <YAxis hide domain={[0, (max: number) => Math.max(max, 1000)]} />
        <Tooltip content={<ChartTooltip />} cursor={{ fill: "var(--bg-hover)" }} />
        <Bar dataKey="costMicros" fill="var(--accent)" radius={[2, 2, 0, 0]} minPointSize={1} />
      </BarChart>
    </ResponsiveContainer>
  );
}
