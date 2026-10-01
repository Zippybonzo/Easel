"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiGet } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import type { AnalyticsRange, PageAnalytics } from "@/server/analytics";
import { BarChart3 } from "lucide-react";
import { useEffect, useState } from "react";
import { Avatar } from "../avatar";
import { EmptyState } from "../empty-state";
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

  useEffect(() => {
    let live = true;
    setDenied(false);
    apiGet<Result>(`/api/pages/${pageId}/analytics?range=${range}`)
      .then((r) => {
        if (live) setData(r);
      })
      .catch((e) => {
        if (live && e instanceof ApiError && e.status === 403) setDenied(true);
      });
    return () => {
      live = false;
    };
  }, [pageId, range]);

  if (denied)
    return (
      <EmptyState
        compact
        icon={<BarChart3 size={18} />}
        title="Not available"
        description="Page analytics is only shown to workspace members."
      />
    );

  if (data && !data.enabled)
    return (
      <EmptyState
        compact
        icon={<BarChart3 size={18} />}
        title="Page analytics is off"
        description="An admin can turn it on in workspace settings."
      />
    );

  return (
    <div className="flex flex-col gap-5 p-4">
      <div className="flex gap-1">
        {RANGES.map((r) => (
          <button
            type="button"
            key={r.value}
            onClick={() => setRange(r.value)}
            className={cn(
              "easel-hover h-7 rounded-[10px] px-2.5 text-[13px] font-medium",
              range === r.value
                ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                : "text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]",
            )}
          >
            {r.label}
          </button>
        ))}
      </div>

      {data?.enabled ? (
        <>
          <div className="grid grid-cols-2 gap-4">
            <Stat label="Views" value={data.totals.views} />
            <Stat label="Unique viewers" value={data.totals.uniqueViewers} />
          </div>
          <ViewsChart daily={data.daily} />
          <section>
            <div className="mb-2 text-[12px] font-medium text-[var(--text-tertiary)]">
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
                  <li
                    key={e.userId}
                    className="easel-hover -mx-2 flex items-center gap-2 rounded-[8px] px-2 py-1.5 hover:bg-[var(--bg-hover)]"
                  >
                    <Avatar name={e.name} src={e.avatarUrl} userId={e.userId} size={22} />
                    <span className="min-w-0 flex-1 truncate text-[14px]">{e.name}</span>
                    <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
                      {relativeTime(e.lastEditedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="text-[14px] text-[var(--text-tertiary)]">No edits yet</div>
            )}
          </section>
        </>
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
      <div className="text-[12px] text-[var(--text-tertiary)]">{label}</div>
      <div className="text-[28px] font-semibold leading-9 tracking-tight tabular-nums">
        {value.toLocaleString("en-GB")}
      </div>
    </div>
  );
}
