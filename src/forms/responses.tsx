"use client";

import { useDatabase } from "@/database/ui/context";
import { apiGet } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { ErrorNotice } from "@/ui/error-boundary";
import { Download, Inbox } from "@/ui/icons";
import { Skeleton } from "@/ui/skeleton";
import { useEffect, useState } from "react";

type Summary = {
  total: number;
  questions: any[];
};

export function FormResponses({ viewId }: { viewId: string }) {
  const { openRow } = useDatabase();
  const [responses, setResponses] = useState<any[] | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [tab, setTab] = useState<"responses" | "summary">("responses");

  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setFailed(false);
    apiGet<{ responses: any[]; summary: Summary }>(`/api/forms/${viewId}/responses`)
      .then((r) => {
        if (!live) return;
        setResponses(r.responses);
        setSummary(r.summary);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [viewId, attempt]);

  if (!responses && failed)
    return (
      <ErrorNotice
        title="The responses couldn’t be loaded"
        detail="Check your connection and try again."
        onRetry={() => setAttempt((n) => n + 1)}
      />
    );
  if (!responses) return <Skeleton className="h-48 w-full" radius={12} />;

  const empty = (
    <EmptyState
      compact
      icon={<Inbox size={16} aria-hidden />}
      title="No responses yet"
      description="Share the form link and answers will show up here as they arrive."
    />
  );

  return (
    <div className="flex flex-col">
      <div className="mb-2 flex flex-wrap items-center gap-1">
        {(["responses", "summary"] as const).map((t) => (
          <button
            type="button"
            key={t}
            aria-pressed={tab === t}
            onClick={() => setTab(t)}
            className={`easel-hover h-7 rounded-[8px] px-2 text-[14px] font-medium capitalize hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] ${
              tab === t ? "bg-[var(--bg-hover)]" : "text-[var(--text-secondary)]"
            }`}
          >
            {t}
          </button>
        ))}
        <span className="ml-2 text-[12px] tabular-nums text-[var(--text-tertiary)]">
          {responses.length} {responses.length === 1 ? "response" : "responses"}
        </span>
        <Button
          size="sm"
          variant="subtle"
          className="ml-auto"
          disabled={!responses.length}
          onClick={() => window.open(`/api/forms/${viewId}/responses.csv`)}
        >
          <Download size={14} aria-hidden /> Export CSV
        </Button>
      </div>

      {tab === "responses" ? (
        <div className="flex flex-col">
          {responses.length
            ? responses.map((r) => (
                // Each response is a row of the database: opening it shows every answer.
                <button
                  type="button"
                  key={r.id}
                  onClick={() => openRow(r.page_id)}
                  className="easel-hover -mx-1.5 flex min-h-[38px] items-center gap-2 rounded-[8px] border-b border-[var(--border)] px-1.5 py-1.5 text-left text-[14px] last:border-b-0 hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] [@media(pointer:coarse)]:min-h-[44px]"
                >
                  <Avatar
                    name={r.global_name || r.username || "Anonymous"}
                    src={r.avatar_url}
                    userId={r.submitted_by ?? "anon"}
                    size={22}
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {r.title || r.preview || "Untitled response"}
                  </span>
                  <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-secondary)]">
                    {relativeTime(r.submitted_at)}
                  </span>
                </button>
              ))
            : empty}
        </div>
      ) : !responses.length ? (
        empty
      ) : (
        <div className="flex flex-col gap-5">
          {summary?.questions.map((q: any) => (
            <div key={q.propertyId}>
              <h3 className="mb-2 text-[14px] font-medium">{q.name}</h3>
              {q.data ? (
                <div className="flex flex-col gap-1.5">
                  {q.data.map((d: any) => (
                    <div key={d.label} className="flex items-center gap-2 text-[13px]">
                      <span
                        className="w-32 shrink-0 truncate text-[var(--text-secondary)]"
                        title={d.label}
                      >
                        {d.label}
                      </span>
                      <span className="h-4 flex-1 overflow-hidden rounded-[3px] bg-[var(--bg-hover)]">
                        <span
                          className="block h-full rounded-[3px] bg-[var(--accent)]"
                          style={{ width: `${(d.count / (summary.total || 1)) * 100}%` }}
                        />
                      </span>
                      <span className="w-8 shrink-0 text-right tabular-nums">{d.count}</span>
                    </div>
                  ))}
                </div>
              ) : q.average !== undefined ? (
                <p className="text-[13px] tabular-nums text-[var(--text-secondary)]">
                  Average {q.average?.toFixed(2) ?? "—"} · min {q.min ?? "—"} · max {q.max ?? "—"} ·{" "}
                  {q.count} answers
                </p>
              ) : (
                <ul className="flex flex-col gap-0.5 text-[13px] text-[var(--text-secondary)]">
                  {(q.samples ?? []).map((s: string, i: number) => (
                    <li key={i} className="truncate">
                      {s}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
