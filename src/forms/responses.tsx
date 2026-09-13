"use client";

import { apiGet } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { Skeleton } from "@/ui/skeleton";
import { Download, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";

type Summary = {
  total: number;
  questions: any[];
};

export function FormResponses({ viewId }: { viewId: string }) {
  const [responses, setResponses] = useState<any[] | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [tab, setTab] = useState<"responses" | "summary">("responses");

  useEffect(() => {
    apiGet<{ responses: any[]; summary: Summary }>(`/api/forms/${viewId}/responses`).then((r) => {
      setResponses(r.responses);
      setSummary(r.summary);
    });
  }, [viewId]);

  if (!responses) return <Skeleton className="h-48 w-full" />;

  return (
    <div className="flex flex-col">
      <div className="mb-2 flex items-center gap-1">
        {(["responses", "summary"] as const).map((t) => (
          <button
            type="button"
            key={t}
            onClick={() => setTab(t)}
            className={`h-7 rounded-[4px] px-2 text-[14px] capitalize ${
              tab === t ? "bg-[var(--bg-hover)] font-medium" : "text-[var(--text-secondary)]"
            }`}
          >
            {t}
          </button>
        ))}
        <span className="ml-2 text-[12px] text-[var(--text-tertiary)]">
          {responses.length} {responses.length === 1 ? "response" : "responses"}
        </span>
        <Button
          size="sm"
          variant="subtle"
          className="ml-auto"
          onClick={() => window.open(`/api/forms/${viewId}/responses.csv`)}
        >
          <Download size={14} /> Export CSV
        </Button>
      </div>

      {tab === "responses" ? (
        <div className="flex flex-col">
          {responses.length ? (
            responses.map((r) => (
              <div
                key={r.id}
                className="flex items-center gap-2 border-b border-[var(--border)] py-2 text-[14px]"
              >
                <Avatar
                  name={r.global_name || r.username || "Anonymous"}
                  src={r.avatar_url}
                  userId={r.submitted_by ?? "anon"}
                  size={22}
                />
                <span className="min-w-0 flex-1 truncate">{r.title || "Untitled"}</span>
                <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
                  {relativeTime(r.submitted_at)}
                </span>
              </div>
            ))
          ) : (
            <p className="py-12 text-center text-[14px] text-[var(--text-tertiary)]">
              No responses yet
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {summary?.questions.map((q: any) => (
            <div key={q.propertyId}>
              <h3 className="mb-2 text-[14px] font-medium">{q.name}</h3>
              {q.data ? (
                <div className="flex flex-col gap-1.5">
                  {q.data.map((d: any) => (
                    <div key={d.label} className="flex items-center gap-2 text-[13px]">
                      <span className="w-32 shrink-0 truncate text-[var(--text-secondary)]">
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
                <p className="text-[13px] text-[var(--text-secondary)]">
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
