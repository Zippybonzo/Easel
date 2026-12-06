"use client";

import { streamAi } from "@/ai/client";
import { openAgent } from "@/ai/open";
import { MENTION_KINDS } from "@/lib/block-schema";
import { apiGet } from "@/lib/fetcher";
import { Calendar, useCalendarMonth } from "@/ui/date-picker";
import { AlarmClock, AlertCircle, Check, Loader2 } from "@/ui/icons";
import { Switch } from "@/ui/inputs";
import { PageIcon } from "@/ui/page-icon";
import { PageTitle } from "@/ui/page-title";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { createReactInlineContentSpec, useBlockNoteEditor } from "@blocknote/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { sendAgentMention } from "../agent-mention";
import {
  formatLongDate,
  formatMentionDate,
  formatReminderTime,
  parseIsoDay,
  reminderAt,
} from "../natural-date";
import { Favicon } from "./block-chrome";
import { useEaselEditorContext } from "./editor-context";
import { announcePageRef, usePageRef } from "./page-blocks";

const pad = (n: number) => String(n).padStart(2, "0");

const dateLabel = (day: string) => {
  const parsed = parseIsoDay(day);
  return parsed ? formatLongDate(parsed) : "";
};

function PageMention({ id, label }: { id: string; label: string }) {
  const page = usePageRef(id);
  const router = useRouter();
  return (
    <a
      href={`/${id}`}
      onClick={(e) => {
        // Modified and middle clicks open a new tab (a new desktop tab in Easel Desktop).
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        announcePageRef(page);
        router.push(`/${id}`);
      }}
      className="easel-mention-page inline-flex items-baseline gap-1 rounded-[4px] px-0.5 font-medium underline decoration-[var(--text-quaternary)] underline-offset-2 transition-colors hover:bg-[var(--bg-hover)]"
    >
      <span className="relative top-[2px] inline-flex">
        <PageIcon icon={page?.icon} size={16} kind={page?.kind ?? "page"} />
      </span>
      {page ? (
        <PageTitle
          title={page.title}
          firstLine={page.firstLine}
          mutedClassName="text-[var(--text-secondary)]"
        />
      ) : (
        label || "Untitled"
      )}
    </a>
  );
}

type RunState = "working" | "done" | "failed" | "other";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * How a sent agent mention's run is going, for the person who sent it ("other" for everyone
 * else: the server answers 404 for a conversation that isn't theirs). One request on mount; if
 * it is still working, one stream that ends when the run does, then a re-check, paced so a
 * stream that ends at once (nothing live to follow) can't turn into a loop.
 */
function useMentionRun(threadId: string): RunState | null {
  const [state, setState] = useState<RunState | null>(null);
  useEffect(() => {
    if (!threadId) return setState(null);
    let live = true;
    const controller = new AbortController();
    (async () => {
      for (let round = 0; live && round < 8; round++) {
        let next: RunState;
        try {
          next = (
            await apiGet<{ state: Exclude<RunState, "other"> }>(`/api/ai/page-mentions/${threadId}`)
          ).state;
        } catch {
          if (live) setState("other");
          return;
        }
        if (!live) return;
        setState(next);
        if (next !== "working") return;
        await streamAi(`/api/ai/threads/${threadId}/stream`, null, {
          method: "GET",
          signal: controller.signal,
          onEvent: () => {},
        }).catch(() => {});
        await sleep(Math.min(1500 * 2 ** round, 20_000));
      }
    })();
    return () => {
      live = false;
      controller.abort();
    };
  }, [threadId]);
  return state;
}

function AgentMention({
  id,
  label,
  threadId,
  editable,
}: { id: string; label: string; threadId: string; editable: boolean }) {
  const { pageId } = useEaselEditorContext();
  const editor = useBlockNoteEditor<any, any, any>();
  const run = useMentionRun(threadId);
  const [open, setOpen] = useState(false);
  const [fromBlock, setFromBlock] = useState<string | null>(null);
  const mine = run !== null && run !== "other";
  const chip = (
    <span
      className={`easel-mention-agent inline-flex items-baseline gap-1 whitespace-nowrap rounded-[4px] px-1 font-medium text-[var(--ai,var(--accent))] transition-colors hover:bg-[var(--bg-hover)] ${threadId ? "" : "underline decoration-dotted underline-offset-2"}`}
      title={threadId ? undefined : "Not sent yet"}
    >
      <span aria-hidden>@</span>
      {label || "agent"}
      {run === "working" ? (
        <span className="relative top-[2px] inline-flex" role="img" aria-label="Working">
          <Loader2 size={13} className="easel-spin" aria-hidden />
        </span>
      ) : run === "done" ? (
        <span className="relative top-[2px] inline-flex" role="img" aria-label="Done">
          <Check size={13} aria-hidden />
        </span>
      ) : run === "failed" ? (
        <span className="relative top-[2px] inline-flex" role="img" aria-label="Didn’t finish">
          <AlertCircle size={13} aria-hidden />
        </span>
      ) : null}
    </span>
  );
  if (threadId && mine)
    return (
      <button
        type="button"
        className="cursor-pointer"
        onClick={() => openAgent({ threadId, ...(id === "easel" ? {} : { agentId: id }) })}
      >
        {chip}
      </button>
    );
  if (threadId || !editable || !pageId) return chip;
  // Not sent: a click offers to send it, using the text after it in the same block.
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <span
          role="button"
          tabIndex={-1}
          className="cursor-pointer"
          onClick={(e) =>
            setFromBlock(e.currentTarget.closest("[data-id]")?.getAttribute("data-id") ?? null)
          }
        >
          {chip}
        </span>
      </PopoverTrigger>
      <PopoverContent className="w-[240px] p-2" onOpenAutoFocus={(e) => e.preventDefault()}>
        <p className="px-1 pb-2 text-[13px] text-[var(--text-secondary)]">
          Type what {label} should do after the mention, then send it.
        </p>
        <button
          type="button"
          className="easel-hover flex h-8 w-full items-center justify-center rounded-[6px] bg-[var(--accent-fill)] text-[14px] font-medium text-white hover:bg-[var(--accent-fill-hover)]"
          onClick={() => {
            setOpen(false);
            const here = fromBlock ?? editor.getTextCursorPosition().block.id;
            void sendAgentMention(editor, pageId, here, { agentId: id });
          }}
        >
          Send
        </button>
      </PopoverContent>
    </Popover>
  );
}

function LinkMention({ url, label }: { url: string; label: string }) {
  let host = url;
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {}
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="easel-mention-link inline-flex items-baseline gap-1 rounded-[4px] px-0.5 underline decoration-[var(--text-quaternary)] underline-offset-2 transition-colors hover:bg-[var(--bg-hover)]"
    >
      <span className="relative top-[2px] inline-flex">
        <Favicon url={url} size={14} />
      </span>
      <span className="text-[var(--text-secondary)]">{host}</span>
      {label && label !== url ? <span className="font-medium">{label}</span> : null}
    </a>
  );
}

function DateMention({
  date,
  reminder,
  editable,
  onChange,
}: {
  date: string;
  reminder: string;
  editable: boolean;
  onChange: (next: { date: string; reminder: string; remindUser?: string }) => void;
}) {
  const { userId } = useEaselEditorContext();
  const [open, setOpen] = useState(false);
  const parsed = parseIsoDay(date);
  const [month, setMonth] = useCalendarMonth(date ? `${date}T00:00:00.000Z` : null);
  const text = `@${date ? formatMentionDate(date) : "date"}${reminder ? ` ${formatReminderTime(reminder)}` : ""}`;
  const chip = (
    <span
      className="easel-mention-date inline-flex items-baseline gap-1 whitespace-nowrap rounded-[4px] px-0.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)]"
      title={parsed ? formatLongDate(parsed) : undefined}
    >
      {text}
      {reminder ? (
        <span
          className="easel-reminder-bell relative top-[2px] inline-flex text-[var(--accent)]"
          role="img"
          aria-label="Reminder set"
        >
          <AlarmClock size={14} aria-hidden />
        </span>
      ) : null}
    </span>
  );
  if (!editable) return chip;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <span role="button" tabIndex={-1} className="cursor-pointer">
          {chip}
        </span>
      </PopoverTrigger>
      <PopoverContent className="w-[264px] p-2" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="px-1 pb-2 text-[14px] font-medium text-[var(--text-primary)]">
          {parsed ? formatLongDate(parsed) : "Pick a date"}
        </div>
        <Calendar
          selected={date ? `${date}T00:00:00.000Z` : null}
          month={month}
          onMonthChange={setMonth}
          onSelect={({ y, m, d }) => {
            const next = `${y}-${pad(m)}-${pad(d)}`;
            const time = reminder ? new Date(reminder) : null;
            onChange({
              date: next,
              reminder: time ? reminderAt(next, time.getHours(), time.getMinutes()) : "",
            });
          }}
        />
        <label className="mt-2 flex min-h-[30px] items-center justify-between gap-2 rounded-[6px] px-1 text-[14px] text-[var(--text-primary)]">
          <span className="flex min-w-0 items-center gap-2">
            <AlarmClock size={15} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
            Remind me{reminder ? ` at ${formatReminderTime(reminder)}` : ""}
          </span>
          <Switch
            checked={!!reminder}
            onCheckedChange={(on: boolean) =>
              onChange({
                date,
                reminder: on && date ? reminderAt(date) : "",
                remindUser: on && date ? (userId ?? "") : "",
              })
            }
          />
        </label>
      </PopoverContent>
    </Popover>
  );
}

export const Mention = createReactInlineContentSpec(
  {
    type: "mention",
    propSchema: {
      kind: { default: "user", values: MENTION_KINDS as unknown as string[] },
      id: { default: "" },
      label: { default: "" },
      date: { default: "" },
      reminder: { default: "" },
      remindUser: { default: "" },
      url: { default: "" },
      threadId: { default: "" },
    },
    content: "none",
  },
  {
    render: ({ inlineContent, updateInlineContent, editor }) => {
      const { kind, id, label, date, reminder, remindUser, url } = inlineContent.props;
      if (kind === "date")
        return (
          <DateMention
            date={date}
            reminder={reminder}
            editable={editor.isEditable}
            onChange={(next) =>
              updateInlineContent({
                type: "mention",
                props: {
                  ...inlineContent.props,
                  ...next,
                  remindUser: next.reminder ? (next.remindUser ?? remindUser) : "",
                  label: dateLabel(next.date),
                },
              } as any)
            }
          />
        );
      if (kind === "page") return <PageMention id={id} label={label} />;
      if (kind === "link") return <LinkMention url={url} label={label} />;
      if (kind === "agent")
        return (
          <AgentMention
            id={id}
            label={label}
            threadId={(inlineContent.props as { threadId?: string }).threadId ?? ""}
            editable={editor.isEditable}
          />
        );
      return (
        <span className="easel-mention-user whitespace-nowrap rounded-[4px] px-0.5 font-medium text-[var(--text-secondary)]">
          <span className="text-[var(--text-tertiary)]" aria-hidden>
            @
          </span>
          {label || "someone"}
        </span>
      );
    },
  },
);
