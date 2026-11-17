"use client";

import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type Point = { day: string; views: number };

const shortDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

function ChartTooltip({ active, payload }: { active?: boolean; payload?: { payload: Point }[] }) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="rounded-[6px] bg-[var(--bg-tooltip)] px-2 py-[5px] text-[12px] leading-[16px] tabular-nums text-white/90 shadow-[var(--shadow-popover)]">
      <span className="text-white/60">{shortDay(point.day)}</span>{" "}
      <span className="font-medium">
        {point.views.toLocaleString("en-GB")} {point.views === 1 ? "view" : "views"}
      </span>
    </div>
  );
}

export function ViewsChart({ daily }: { daily: Point[] }) {
  const last = daily.length - 1;
  return (
    <div className="h-[120px] w-full" role="img" aria-label="Daily page views">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={daily}
          margin={{ top: 4, right: 0, bottom: 0, left: 0 }}
          barCategoryGap="20%"
        >
          <XAxis
            dataKey="day"
            axisLine={false}
            tickLine={false}
            interval="preserveStartEnd"
            ticks={daily.length ? [daily[0]!.day, daily[last]!.day] : []}
            tickFormatter={shortDay}
            tick={{ fontSize: 11, fill: "var(--text-tertiary)" }}
          />
          <YAxis hide allowDecimals={false} domain={[0, (max: number) => Math.max(max, 1)]} />
          <Tooltip content={<ChartTooltip />} cursor={{ fill: "var(--bg-hover)" }} />
          <Bar dataKey="views" fill="var(--accent)" radius={[2, 2, 0, 0]} minPointSize={0} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
