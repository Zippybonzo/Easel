"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiGet } from "@/lib/fetcher";
import type { AnalyticsRange, PageAnalytics } from "@/server/analytics";
import { BarChart3 } from "@/ui/icons";
import { useEffect, useState } from "react";
import { Avatar } from "../avatar";
import { Timestamp } from "../comments/timestamp";
import { EmptyState } from "../empty-state";
import { PanelError } from "../panel-error";
import { Skeleton } from "../skeleton";
import { ViewsChart } from "./views-chart";

const RANGES: { value: AnalyticsRange; label: string }[] = [
  { value: 7, label: "7 days" },
  { value: 28, label: "28 days" },
  { value: 90, label: "90 days" },
];

type Result = PageAnalytics | { enabled: false };

const dateLabel = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function PageAnalyticsPanel({ pageId }: { pageId: string }) {
  const [range, setRange] = useState<AnalyticsRange>(28);
  const [data, setData] = useState<Result | null>(null);
  const [denied, setDenied] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setDenied(false);
    setFailed(false);
    setLoading(true);
    apiGet<Result>(`/api/pages/${pageId}/analytics?range=${range}`)
      .then((r) => {
        if (live) setData(r);
      })
      .catch((e) => {
        if (!live) return;
        if (e instanceof ApiError && e.status === 403) setDenied(true);
        else setFailed(true);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [pageId, range, attempt]);

  if (denied)
    return (
      <EmptyState
        compact
        icon={<BarChart3 size={16} />}
        title="Page analytics isn’t available"
        description="It is only shown to workspace members."
      />
    );

  if (failed && !data)
    return (
      <PanelError title="Could not load page analytics" onRetry={() => setAttempt((n) => n + 1)} />
    );

  if (data && !data.enabled)
    return (
      <EmptyState
        compact
        icon={<BarChart3 size={16} />}
        title="Page analytics is off"
        description="An admin can turn it on in workspace settings."
      />
    );

  return (
    <div className="flex flex-col gap-5 p-4">
      <div className="-mx-1 flex gap-0.5" role="group" aria-label="Period">
        {RANGES.map((r) => (
          <button
            type="button"
            key={r.value}
            onClick={() => setRange(r.value)}
            aria-pressed={range === r.value}
            className={cn(
              "easel-hover h-7 rounded-[6px] px-2 text-[14px] tabular-nums",
              range === r.value
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
            )}
          >
            {r.label}
          </button>
        ))}
      </div>

      {data?.enabled ? (
        <div
          aria-busy={loading || undefined}
          className={cn("flex flex-col gap-5 transition-opacity", loading && "opacity-60")}
        >
          <div className="grid grid-cols-2 gap-4">
            <Stat label="Views" value={data.totals.views} />
            <Stat label="Unique viewers" value={data.totals.uniqueViewers} />
          </div>
          {data.totals.views ? (
            <ViewsChart daily={data.daily} />
          ) : (
            <div className="flex h-[120px] items-center justify-center rounded-[6px] bg-[var(--bg-secondary)] px-4 text-center text-[13px] text-[var(--text-secondary)]">
              No views in the last {range} days
            </div>
          )}
          <section>
            <div className="mb-2 text-[12px] font-medium text-[var(--text-secondary)]">
              Contributors
            </div>
            {data.creator ? (
              <div className="mb-2 flex items-center gap-2 text-[14px] text-[var(--text-secondary)]">
                <Avatar
                  name={data.creator.name}
                  src={data.creator.avatarUrl}
                  userId={data.creator.userId}
                  size={22}
                />
                <span className="min-w-0 truncate">
                  Created by{" "}
                  <span className="font-medium text-[var(--text-primary)]">
                    {data.creator.name}
                  </span>{" "}
                  · {dateLabel(data.creator.createdAt)}
                </span>
              </div>
            ) : (
              <div className="mb-2 text-[14px] text-[var(--text-secondary)]">
                Created {dateLabel(data.createdAt)}
              </div>
            )}
            {data.editors.length ? (
              <ul className="flex flex-col">
                {data.editors.map((e) => (
                  <li key={e.userId} className="flex min-h-[30px] items-center gap-2 py-1">
                    <Avatar name={e.name} src={e.avatarUrl} userId={e.userId} size={22} />
                    <span className="min-w-0 flex-1 truncate text-[14px]">{e.name}</span>
                    <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
                      Edited <Timestamp iso={e.lastEditedAt} />
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="text-[14px] text-[var(--text-secondary)]">No edits yet</div>
            )}
          </section>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <div className="text-[12px] font-medium text-[var(--text-secondary)]">{label}</div>
      <div className="text-[28px] font-semibold leading-9 tracking-tight tabular-nums">
        {value.toLocaleString("en-GB")}
      </div>
    </div>
  );
}
