"use client";

import { cn } from "@/lib/cn";
import {
  CalendarClock,
  ChevronRight,
  Clock,
  Eye,
  FileText,
  type LucideIcon,
  MessageSquare,
  Play,
  Webhook,
} from "@/ui/icons";
import { type ReactNode, memo, useId, useState } from "react";
import type { AgentTurn } from "./parts";
import { type RunEntry, runSummary } from "./runs";
import { AgentMessage, useArrival } from "./turn-view";

/**
 * A background run inside a conversation it shares with the person (an agent's one continuing
 * thread): a slim heading that opens onto what the agent did, rather than its standing orders
 * shown as if the person had typed them. What the run said to the person stays in view under
 * the heading; its steps and notes fold away. A stretch of quiet runs folds into one line.
 */

const KIND_ICONS: Record<string, LucideIcon> = {
  check_in: Clock,
  schedule: CalendarClock,
  watch: Eye,
  message: MessageSquare,
  webhook: Webhook,
  manual: Play,
};

function when(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const today = new Date();
  const sameDay = at.toDateString() === today.toDateString();
  return new Intl.DateTimeFormat(undefined, {
    ...(sameDay ? {} : { day: "numeric", month: "short" }),
    hour: "numeric",
    minute: "2-digit",
  }).format(at);
}

/** The heading row: what ran, when, and what came of it. */
function Heading({
  open,
  onToggle,
  controls,
  icon,
  label,
  time,
  summary,
  working,
}: {
  open: boolean;
  onToggle: () => void;
  controls: string;
  icon: ReactNode;
  label: string;
  time: string;
  summary: string;
  working: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls={controls}
      className="easel-hover group/run -mx-1.5 flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-[6px] px-1.5 text-left text-[13px] text-[var(--text-tertiary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] focus-visible:shadow-[var(--shadow-focus)]"
    >
      <ChevronRight size={12} data-open={open} className="easel-chevron shrink-0" />
      <span className="flex shrink-0">{icon}</span>
      <span className="shrink-0 font-medium text-[var(--text-secondary)]">{label}</span>
      {time ? <span className="shrink-0">· {time}</span> : null}
      {summary ? (
        <span className={cn("min-w-0 truncate", working && "ai-shimmer")}>· {summary}</span>
      ) : null}
    </button>
  );
}

/** Folds with the app's collapse motion, so opening a section doesn't jump the conversation. */
function Fold({ id, open, children }: { id: string; open: boolean; children: ReactNode }) {
  return (
    <div
      id={id}
      inert={!open}
      className={cn(
        "grid transition-[grid-template-rows] duration-(--dur-collapse) ease-(--ease-out) [&>*]:transition-opacity [&>*]:duration-(--dur-fade)",
        open ? "grid-rows-[1fr] [&>*]:opacity-100" : "grid-rows-[0fr] [&>*]:opacity-0",
      )}
    >
      {/* Clipped with a margin, so the focus rings of rows inside aren't cut off at its edges. */}
      <div className="min-h-0 overflow-clip [overflow-clip-margin:4px]">{children}</div>
    </div>
  );
}

/** What a run's work is made of: folded under its heading. */
const isWork = (p: AgentTurn["parts"][number]) => p.type === "tools" || p.type === "thoughts";

const spoken = (turn: AgentTurn): AgentTurn => ({
  ...turn,
  parts: turn.parts.filter((p) => !isWork(p)),
});

export const RunSection = memo(function RunSection({
  entry,
  working,
  last,
  onNavigate,
  onAddToPage,
}: {
  entry: RunEntry;
  /** The run is still writing this section. */
  working: boolean;
  last: boolean;
  onNavigate: (url: string) => void;
  onAddToPage?: (markdown: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const rise = useArrival("ai-rise");
  const Icon = KIND_ICONS[entry.run.kind] ?? FileText;
  const turn = entry.reply?.turn ?? null;
  // What the run said to the person: always in view. A quiet run's words are its notes.
  const message = !entry.quiet && turn && turn.parts.some((p) => !isWork(p)) ? spoken(turn) : null;
  const asked = entry.asked.trim();
  const showAsked = !!asked && asked !== entry.run.label;
  return (
    <section className={cn("flex flex-col gap-1.5", rise)} aria-label={entry.run.label}>
      <Heading
        open={open}
        onToggle={() => setOpen((o) => !o)}
        controls={id}
        icon={<Icon size={14} />}
        label={entry.run.label}
        time={when(entry.run.at)}
        summary={runSummary(entry, working)}
        working={working}
      />
      <Fold id={id} open={open}>
        <div className="mb-1 ml-[5px] flex flex-col gap-2 border-l border-[var(--border)] pl-3.5 pt-0.5">
          {showAsked ? (
            <p className="line-clamp-4 whitespace-pre-wrap text-[13px] leading-[19px] text-[var(--text-secondary)]">
              {asked}
            </p>
          ) : null}
          {turn ? (
            <AgentMessage
              turn={message ? { ...turn, parts: turn.parts.filter(isWork) } : turn}
              streaming={false}
              last={false}
              agent={null}
              onNavigate={onNavigate}
            />
          ) : (
            <p className="text-[13px] text-[var(--text-tertiary)]">
              {working ? "Starting…" : "Nothing was recorded for this run."}
            </p>
          )}
        </div>
      </Fold>
      {message ? (
        <AgentMessage
          turn={message}
          streaming={false}
          last={last}
          agent={null}
          onNavigate={onNavigate}
          onAddToPage={onAddToPage}
        />
      ) : null}
    </section>
  );
});

/** Several quiet runs in a row, as one line that opens onto each of them. */
export const QuietRuns = memo(function QuietRuns({
  entries,
  onNavigate,
}: {
  entries: RunEntry[];
  onNavigate: (url: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const first = entries[0]!;
  const lastEntry = entries[entries.length - 1]!;
  const sameKind = entries.every((e) => e.run.label === first.run.label);
  const noun = sameKind
    ? first.run.label === "Check-in"
      ? "check-ins"
      : `${first.run.label.toLowerCase()} runs`
    : "quiet runs";
  const from = when(first.run.at);
  const to = when(lastEntry.run.at);
  const Icon = (sameKind && KIND_ICONS[first.run.kind]) || Clock;
  return (
    <section className="flex flex-col gap-1" aria-label={`${entries.length} ${noun}`}>
      <Heading
        open={open}
        onToggle={() => setOpen((o) => !o)}
        controls={id}
        icon={<Icon size={14} />}
        label={`${entries.length} ${noun}`}
        time={from && to && from !== to ? `${from} – ${to}` : from}
        summary="nothing to raise"
        working={false}
      />
      <Fold id={id} open={open}>
        <div className="ml-[5px] flex flex-col gap-0.5 border-l border-[var(--border)] pl-3.5">
          {entries.map((entry) => (
            <RunSection
              key={entry.id}
              entry={entry}
              working={false}
              last={false}
              onNavigate={onNavigate}
            />
          ))}
        </div>
      </Fold>
    </section>
  );
});
