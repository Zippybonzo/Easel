"use client";

import { formatCredits, formatMicros } from "@/ai/models";
import { cn } from "@/lib/cn";
import { ApiError, apiGet } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { ChevronDown, Clock, MessageSquare, Webhook, Zap } from "@/ui/icons";
import { Skeleton } from "@/ui/skeleton";
import { useCallback, useEffect, useState } from "react";
import type { AgentTurn } from "../agent/parts";
import { STATUS_LABEL, runTitle, triggerLabel } from "./lib";
import { TurnView } from "./test-chat";

type Run = {
  id: string;
  threadId: string | null;
  trigger: string;
  status: string;
  model: string;
  steps: number;
  costMicros: number;
  summary: string | null;
  error: string | null;
  startedAt: string;
  by: { id: string; name: string | null } | null;
};
type Overview = {
  runs: Run[];
  month: { costMicros: number; calls: number; byDay: { day: string; costMicros: number }[] } | null;
};
type Detail = {
  run: { status: string; error: string | null };
  messages: { id: string; role: "user" | "assistant"; parts: unknown[] }[];
};

const dot = (status: string) =>
  status === "error"
    ? "bg-[var(--danger)]"
    : status === "budget"
      ? "bg-[var(--color-text-orange)]"
      : status === "cancelled"
        ? "bg-[var(--text-quaternary)]"
        : status === "running"
          ? "bg-[var(--ai)]"
          : "bg-[var(--color-text-green)]";

function TriggerIcon({ trigger }: { trigger: string }) {
  const Icon =
    trigger === "schedule"
      ? Clock
      : trigger === "webhook"
        ? Webhook
        : trigger === "message" || trigger === "mention"
          ? MessageSquare
          : Zap;
  return <Icon size={14} className="shrink-0 text-[var(--text-tertiary)]" />;
}

/** A small bar chart of the month so far: enough to see a spike, nothing to read closely. */
function Trend({ days }: { days: { day: string; costMicros: number }[] }) {
  if (!days.length) return null;
  const max = Math.max(...days.map((d) => d.costMicros), 1);
  return (
    <div role="img" aria-label="Spend per day this month" className="flex h-9 items-end gap-[3px]">
      {days.slice(-30).map((d) => (
        <span
          key={d.day}
          title={`${d.day}: ${formatMicros(d.costMicros)}`}
          className="w-[6px] rounded-[2px] bg-[var(--ai)] opacity-70"
          style={{ height: `${Math.max(8, (d.costMicros / max) * 100)}%` }}
        />
      ))}
    </div>
  );
}

function RunDetail({ agentId, run }: { agentId: string; run: Run }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    apiGet<Detail>(`/api/ai/agents/${agentId}/runs/${run.id}`)
      .then((d) => live && setDetail(d))
      .catch(
        (e) => live && setError(e instanceof ApiError ? e.message : "Couldn’t open this run."),
      );
    return () => {
      live = false;
    };
  }, [agentId, run.id]);
  if (error) return <p className="text-[13px] text-[var(--danger-text)]">{error}</p>;
  if (!detail) return <Skeleton className="h-16" radius={8} />;
  const user = detail.messages.find((m) => m.role === "user");
  const assistant = detail.messages.find((m) => m.role === "assistant");
  const userText = (user?.parts?.[0] as { text?: string } | undefined)?.text;
  const turn = assistant?.parts?.[0] as AgentTurn | undefined;
  return (
    <div className="space-y-3">
      {run.error ? <p className="text-[13px] text-[var(--danger-text)]">{run.error}</p> : null}
      {userText ? (
        <div>
          <div className="mb-1 text-[12px] font-medium text-[var(--text-tertiary)]">
            {run.trigger === "message" ? "The message" : "It was asked"}
          </div>
          <p className="whitespace-pre-wrap rounded-[8px] bg-[var(--bg-hover)] px-3 py-2 text-[14px] leading-[20px] [overflow-wrap:anywhere]">
            {userText.length > 1200 ? `${userText.slice(0, 1200)}…` : userText}
          </p>
        </div>
      ) : null}
      {turn ? (
        <div>
          <div className="mb-1 text-[12px] font-medium text-[var(--text-tertiary)]">
            What it did
          </div>
          <TurnView turn={turn} running={false} />
        </div>
      ) : !run.error ? (
        <p className="text-[13px] text-[var(--text-tertiary)]">
          {run.summary?.includes("nothing to do")
            ? "Nothing needed doing, so nothing was written."
            : "No conversation was kept for this run."}
        </p>
      ) : null}
    </div>
  );
}

/** What an agent has been up to: its runs and their reasons in words, and what it has spent. */
export function AgentActivity({ agentId, canSeeSpend }: { agentId: string; canSeeSpend: boolean }) {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setData(await apiGet<Overview>(`/api/ai/agents/${agentId}/runs`));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn’t load activity.");
    }
  }, [agentId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (error)
    return (
      <div
        role="alert"
        className="flex items-center justify-between gap-3 rounded-[12px] border border-[var(--border)] px-3 py-3 text-[14px] text-[var(--text-secondary)]"
      >
        {error}{" "}
        <Button size="sm" onClick={() => void load()}>
          Try again
        </Button>
      </div>
    );
  if (!data)
    return (
      <div className="space-y-2" aria-busy>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-[52px]" radius={10} />
        ))}
      </div>
    );

  return (
    <div className="mx-auto max-w-[760px]">
      {canSeeSpend && data.month ? (
        <div className="mb-6 flex items-end justify-between gap-4 rounded-[12px] border border-[var(--border)] px-4 py-3">
          <div>
            <div className="text-[12px] text-[var(--text-secondary)]">Spent this month</div>
            <div className="text-[24px] font-bold leading-[30px]">
              {formatMicros(data.month.costMicros)}
            </div>
            <div className="text-[12px] text-[var(--text-tertiary)]">
              {formatCredits(data.month.costMicros)} credits · {data.month.calls.toLocaleString()}{" "}
              model calls
            </div>
          </div>
          <Trend days={data.month.byDay} />
        </div>
      ) : null}
      {data.runs.length === 0 ? (
        <EmptyState
          compact
          icon={<Clock size={18} />}
          title="Nothing yet"
          description="When this agent runs, whether you asked, a schedule fired, or another agent messaged it, it shows up here with what it did."
        />
      ) : (
        <ol className="divide-y divide-[var(--border)] rounded-[12px] border border-[var(--border)]">
          {data.runs.map((r) => {
            const isOpen = open === r.id;
            return (
              <li key={r.id}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpen(isOpen ? null : r.id)}
                  className="easel-hover flex min-h-[52px] w-full items-center gap-3 px-3.5 py-2 text-left outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
                >
                  <TriggerIcon trigger={r.trigger} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium leading-[20px]">
                      {runTitle(r)}
                    </span>
                    <span className="flex flex-wrap items-center gap-x-2 text-[12px] leading-[17px] text-[var(--text-tertiary)]">
                      <span>{triggerLabel(r.trigger)}</span>
                      <span>{relativeTime(r.startedAt)}</span>
                      {r.steps ? (
                        <span>
                          {r.steps} {r.steps === 1 ? "step" : "steps"}
                        </span>
                      ) : null}
                      {canSeeSpend && r.costMicros ? (
                        <span>{formatCredits(r.costMicros)} credits</span>
                      ) : null}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
                    <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", dot(r.status))} />
                    {STATUS_LABEL[r.status] ?? r.status}
                  </span>
                  <ChevronDown
                    size={14}
                    className={cn(
                      "shrink-0 text-[var(--text-tertiary)] transition-transform",
                      isOpen && "rotate-180",
                    )}
                  />
                </button>
                {isOpen ? (
                  <div className="border-t border-[var(--border)] px-4 py-3.5">
                    <RunDetail agentId={agentId} run={r} />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
