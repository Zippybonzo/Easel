"use client";

import { MENTION_KINDS } from "@/lib/block-schema";
import { Calendar, useCalendarMonth } from "@/ui/date-picker";
import { AlarmClock } from "@/ui/icons";
import { Switch } from "@/ui/inputs";
import { PageIcon } from "@/ui/page-icon";
import { PageTitle } from "@/ui/page-title";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { createReactInlineContentSpec } from "@blocknote/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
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
        if (e.metaKey || e.ctrlKey) return;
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
        <label className="mt-2 flex min-h-[30px] items-center justify-between gap-2 rounded-[8px] px-1 text-[14px] text-[var(--text-primary)]">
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
