"use client";

import { formatCredits, formatMicros, formatTokens } from "@/ai/models";
import { AI_USAGE_KIND_LABELS, type AiUsageKind } from "@/ai/types";
import { cn } from "@/lib/cn";
import type { UsageSummary, UsageTotals } from "@/server/ai/usage";
import { AiMark } from "@/ui/ai";
import { Avatar } from "@/ui/avatar";
import { ArrowDown, ArrowUp } from "@/ui/icons";
import { type ReactNode, useMemo, useState } from "react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { SettingsEmpty, SettingsTabs } from "../primitives";
import { remainderOf } from "./usage-logic";

/**
 * The credits and usage dashboard: totals, a spend-per-day chart and breakdowns by feature,
 * model, person and agent. Presentational: the caller supplies the summary. 1,000 credits are
 * one US dollar, and both are shown.
 */

export type UsageRangeKey = "7" | "30" | "90" | "month";

export const USAGE_RANGES: { value: UsageRangeKey; label: string }[] = [
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "month", label: "This month" },
];

const shortDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

/** Every day from `from` to `to`, so a quiet day is a gap in the chart rather than a missing bar. */
function fillDays(summary: UsageSummary): { day: string; costMicros: number; requests: number }[] {
  const byDay = new Map(summary.byDay.map((d) => [d.day, d]));
  const out: { day: string; costMicros: number; requests: number }[] = [];
  const end = Date.parse(`${summary.to}T00:00:00Z`);
  for (
    let t = Date.parse(`${summary.from}T00:00:00Z`);
    t <= end && out.length < 400;
    t += 86_400_000
  ) {
    const day = new Date(t).toISOString().slice(0, 10);
    const hit = byDay.get(day);
    out.push({ day, costMicros: hit?.costMicros ?? 0, requests: hit?.requests ?? 0 });
  }
  return out;
}

type Point = { day: string; costMicros: number; requests: number };

function ChartTooltip({ active, payload }: { active?: boolean; payload?: { payload: Point }[] }) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="rounded-[8px] bg-[var(--bg-tooltip)] px-2 py-[5px] text-[12px] leading-[16px] tabular-nums text-white/90 shadow-[var(--shadow-popover)]">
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

function SpendChart({ days }: { days: Point[] }) {
  const last = days.length - 1;
  const ticks = days.length
    ? [...new Set([0, Math.round(last / 2), last])].map((i) => days[i]!.day)
    : [];
  const total = days.reduce((sum, d) => sum + d.costMicros, 0);
  return (
    <div
      className="h-[148px] w-full"
      role="img"
      aria-label={`Daily spend from ${days[0] ? shortDay(days[0].day) : ""} to ${days[last] ? shortDay(days[last]!.day) : ""}, ${formatMicros(total)} in total`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={days}
          margin={{ top: 6, right: 0, bottom: 0, left: 0 }}
          barCategoryGap="22%"
        >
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
    </div>
  );
}

function Tile({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="min-w-0 rounded-[12px] bg-[var(--bg-primary)] px-3.5 py-3 shadow-[var(--shadow-card)]">
      <div className="truncate text-[12px] font-medium text-[var(--text-secondary)]">{label}</div>
      <div className="mt-1 truncate text-[20px] font-semibold leading-7 tabular-nums">{value}</div>
      <div className="truncate text-[12px] tabular-nums text-[var(--text-tertiary)]">
        {hint ?? " "}
      </div>
    </div>
  );
}

type Dimension = "kind" | "model" | "user" | "agent";
type Row = {
  key: string;
  name: string;
  sub?: string;
  avatar?: { name: string; src: string | null; id: string };
} & UsageTotals;
type SortKey = "name" | "requests" | "tokens" | "costMicros";

const tokensOf = (t: UsageTotals) => t.promptTokens + t.completionTokens;

export function UsageReport({
  summary,
  modelName,
  range,
  onRange,
  rangeLabel,
  className,
}: {
  summary: UsageSummary;
  modelName: (id: string) => string;
  range?: UsageRangeKey;
  onRange?: (range: UsageRangeKey) => void;
  rangeLabel: string;
  className?: string;
}) {
  const [dimension, setDimension] = useState<Dimension>("kind");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({
    key: "costMicros",
    dir: "desc",
  });
  const days = useMemo(() => fillDays(summary), [summary]);
  const { totals } = summary;
  const empty = totals.requests === 0;

  const rows: Row[] = useMemo(() => {
    // The rest of the total that a table leaves out gets a row of its own (see `remainderOf`).
    const withRest = (list: Row[], name: string): Row[] => {
      const rest = remainderOf(list, summary.totals);
      return rest ? [...list, { ...rest, key: "__rest", name }] : list;
    };
    switch (dimension) {
      case "kind":
        return summary.byKind.map((r) => ({
          ...r,
          key: r.kind,
          name: AI_USAGE_KIND_LABELS[r.kind as AiUsageKind] ?? r.kind,
        }));
      case "model":
        return withRest(
          summary.byModel.map((r) => ({
            ...r,
            key: r.model,
            name: modelName(r.model),
            sub: r.model,
          })),
          "Other models",
        );
      case "user":
        return withRest(
          summary.byUser.map((r) => ({
            ...r,
            key: r.userId,
            name: r.name ?? "Former member",
            avatar: { name: r.name ?? "?", src: r.avatarUrl, id: r.userId },
          })),
          "Automated runs",
        );
      case "agent":
        return withRest(
          summary.byAgent.map((r) => ({
            ...r,
            key: r.agentId,
            name: r.name ?? "Deleted agent",
          })),
          "Easel Agent and other features",
        );
    }
  }, [dimension, summary, modelName]);

  const sorted = useMemo(() => {
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      if (sort.key === "name") return a.name.localeCompare(b.name) * dir;
      const av = sort.key === "tokens" ? tokensOf(a) : a[sort.key];
      const bv = sort.key === "tokens" ? tokensOf(b) : b[sort.key];
      return (av - bv) * dir || a.name.localeCompare(b.name);
    });
  }, [rows, sort]);

  // Share is of money spent; when everything was free it falls back to share of requests.
  const byMoney = totals.costMicros > 0;
  const shareOf = (r: Row) =>
    byMoney
      ? totals.costMicros
        ? r.costMicros / totals.costMicros
        : 0
      : totals.requests
        ? r.requests / totals.requests
        : 0;

  const head = (key: SortKey, label: string, align: "left" | "right") => {
    const on = sort.key === key;
    return (
      <button
        type="button"
        onClick={() =>
          setSort((s) =>
            s.key === key
              ? { key, dir: s.dir === "desc" ? "asc" : "desc" }
              : { key, dir: key === "name" ? "asc" : "desc" },
          )
        }
        className={cn(
          "easel-hover flex h-6 items-center gap-0.5 rounded-[6px] px-1 text-[12px] font-medium outline-none hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)]",
          align === "right" && "ml-auto",
          on ? "text-[var(--text-primary)]" : "text-[var(--text-tertiary)]",
        )}
      >
        {label}
        {on ? sort.dir === "desc" ? <ArrowDown size={11} /> : <ArrowUp size={11} /> : null}
      </button>
    );
  };

  const ariaSort = (key: SortKey) =>
    sort.key === key ? (sort.dir === "desc" ? "descending" : "ascending") : "none";

  const counts = {
    kind: summary.byKind.length,
    model: summary.byModel.length,
    user: summary.byUser.length,
    agent: summary.byAgent.length,
  };

  return (
    <div className={className}>
      {onRange && range ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <SettingsTabs label="Date range" value={range} onChange={onRange} tabs={USAGE_RANGES} />
          <span className="text-[12px] text-[var(--text-tertiary)]">
            {shortDay(summary.from)} to {shortDay(summary.to)} · days are UTC
          </span>
        </div>
      ) : (
        <div className="mb-3 text-[12px] text-[var(--text-tertiary)]">
          {rangeLabel} · {shortDay(summary.from)} to {shortDay(summary.to)} · days are UTC
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
        <Tile
          label="Credits used"
          value={formatCredits(totals.costMicros)}
          hint="1,000 credits = $1"
        />
        <Tile label="Spent" value={formatMicros(totals.costMicros)} hint="Charged by OpenRouter" />
        <Tile
          label="Requests"
          value={totals.requests.toLocaleString("en-US")}
          hint={
            totals.requests
              ? `${formatMicros(totals.costMicros / totals.requests)} each, on average`
              : undefined
          }
        />
        <Tile
          label="Tokens"
          value={formatTokens(tokensOf(totals))}
          hint={
            tokensOf(totals)
              ? `${formatTokens(totals.promptTokens)} in · ${formatTokens(totals.completionTokens)} out`
              : undefined
          }
        />
      </div>

      {empty ? (
        <SettingsEmpty
          icon={<AiMark size={16} tone="current" />}
          description="When people use Easel Agent, writing tools or autofill, what it costs shows up here, by day, feature, model, person and agent."
        >
          No AI usage in this period
        </SettingsEmpty>
      ) : (
        <>
          <div className="mt-6">
            <h4 className="mb-1 text-[13px] font-medium">Spend per day</h4>
            <SpendChart days={days} />
          </div>

          <div className="mt-6">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-[13px] font-medium">Breakdown</h4>
              <SettingsTabs
                label="Break down by"
                value={dimension}
                onChange={setDimension}
                tabs={[
                  { value: "kind", label: "Feature" },
                  { value: "model", label: "Model", count: counts.model },
                  { value: "user", label: "Person", count: counts.user },
                  { value: "agent", label: "Agent", count: counts.agent },
                ]}
              />
            </div>
            {sorted.length ? (
              <div className="easel-settings-table" role="table" aria-label="Usage breakdown">
                <div data-head className="gap-3" role="row">
                  <span className="min-w-0 flex-1" role="columnheader" aria-sort={ariaSort("name")}>
                    {head("name", "Name", "left")}
                  </span>
                  <span
                    className="hidden w-[72px] text-right sm:block"
                    role="columnheader"
                    aria-sort={ariaSort("requests")}
                  >
                    {head("requests", "Requests", "right")}
                  </span>
                  <span
                    className="hidden w-[64px] text-right sm:block"
                    role="columnheader"
                    aria-sort={ariaSort("tokens")}
                  >
                    {head("tokens", "Tokens", "right")}
                  </span>
                  <span
                    className="w-[72px] text-right"
                    role="columnheader"
                    aria-sort={ariaSort("costMicros")}
                  >
                    {head("costMicros", "Credits", "right")}
                  </span>
                  <span className="hidden w-[116px] sm:block" role="columnheader">
                    <span className="px-1 text-[12px] font-medium">Share</span>
                  </span>
                </div>
                {sorted.map((r) => {
                  const share = shareOf(r);
                  return (
                    <div key={r.key} data-tr className="gap-3 py-1.5" role="row">
                      <div className="flex min-w-0 flex-1 items-center gap-2" role="cell">
                        {r.avatar ? (
                          <Avatar
                            name={r.avatar.name}
                            src={r.avatar.src}
                            userId={r.avatar.id}
                            size={20}
                          />
                        ) : null}
                        <div className="min-w-0">
                          <div className="truncate text-[14px]" title={r.name}>
                            {r.name}
                          </div>
                          {r.sub ? (
                            <div
                              className="truncate text-[12px] text-[var(--text-tertiary)]"
                              title={r.sub}
                            >
                              {r.sub}
                            </div>
                          ) : (
                            <div className="text-[12px] text-[var(--text-tertiary)] sm:hidden">
                              {r.requests.toLocaleString("en-US")} requests
                            </div>
                          )}
                        </div>
                      </div>
                      <span
                        className="hidden w-[72px] text-right text-[13px] tabular-nums text-[var(--text-secondary)] sm:block"
                        role="cell"
                      >
                        {r.requests.toLocaleString("en-US")}
                      </span>
                      <span
                        className="hidden w-[64px] text-right text-[13px] tabular-nums text-[var(--text-secondary)] sm:block"
                        role="cell"
                      >
                        {formatTokens(tokensOf(r))}
                      </span>
                      <span
                        className="w-[72px] text-right text-[14px] tabular-nums"
                        role="cell"
                        title={formatMicros(r.costMicros)}
                      >
                        {formatCredits(r.costMicros)}
                      </span>
                      <span className="hidden w-[116px] items-center gap-2 sm:flex" role="cell">
                        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-hover)]">
                          <span
                            className="block h-full rounded-full bg-[var(--accent)]"
                            style={{ width: `${Math.max(share > 0 ? 3 : 0, share * 100)}%` }}
                          />
                        </span>
                        <span className="w-8 text-right text-[12px] tabular-nums text-[var(--text-tertiary)]">
                          {Math.round(share * 100)}%
                        </span>
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <SettingsEmpty>
                {dimension === "agent" ? "No custom agents have been used yet" : "Nothing recorded"}
              </SettingsEmpty>
            )}
            {!byMoney && sorted.length ? (
              <p className="mt-2 text-[12px] text-[var(--text-tertiary)]">
                Everything in this period ran on free models, so shares are of requests.
              </p>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
