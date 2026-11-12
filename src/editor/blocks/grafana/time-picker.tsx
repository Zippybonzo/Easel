"use client";

import { cn } from "@/lib/cn";
import { fuzzyFilter } from "@/lib/fuzzy";
import {
  QUICK_RANGES,
  type TimeRange,
  describeRange,
  formatAbsolute,
  parseTime,
  validateRange,
} from "@/lib/grafana/time";
import { Button } from "@/ui/button";
import { Calendar, useCalendarMonth } from "@/ui/date-picker";
import { CalendarDays, Check, Search } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";

const RECENT_KEY = "easel:grafana:recent-ranges";

function readRecent(): TimeRange[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(raw)
      ? raw.filter((r) => typeof r?.from === "string" && typeof r?.to === "string").slice(0, 4)
      : [];
  } catch {
    return [];
  }
}

function rememberRecent(range: TimeRange) {
  try {
    const next = [range, ...readRecent().filter((r) => r.from !== range.from || r.to !== range.to)];
    localStorage.setItem(RECENT_KEY, JSON.stringify(next.slice(0, 4)));
  } catch {}
}

/** The viewer's zone, as Grafana's footer shows it: "Europe/London" and "UTC+01:00". */
function zoneLabel() {
  const name = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "Local";
  const offset = -new Date().getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  return {
    name,
    offset: `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`,
  };
}

/** The calendar keys days in UTC, so a local date is handed to it as that day at UTC midnight. */
const calendarIso = (ms: number | null) => {
  if (ms === null) return null;
  const d = new Date(ms);
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString();
};

function TimeField({
  label,
  value,
  onChange,
  onSubmit,
  invalid,
  onCalendar,
  calendarOpen,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  invalid: boolean;
  onCalendar: () => void;
  calendarOpen: boolean;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[12px] font-medium text-[var(--text-secondary)]">{label}</span>
      <span className="flex items-center gap-1">
        <Input
          value={value}
          aria-invalid={invalid || undefined}
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") onSubmit();
          }}
          className={cn(
            "font-mono text-[13px]",
            invalid && "shadow-[inset_0_0_0_1px_var(--danger)]",
          )}
        />
        <button
          type="button"
          aria-label={label === "From" ? "Pick the start date" : "Pick the end date"}
          aria-pressed={calendarOpen}
          onClick={onCalendar}
          className={cn(
            "easel-hover flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)]",
            calendarOpen && "bg-[var(--bg-active)] text-[var(--text-primary)]",
          )}
        >
          <CalendarDays size={15} />
        </button>
      </span>
    </label>
  );
}

/**
 * Grafana's time picker: type an absolute or relative range (now-7d, now/d, 2026-10-24 19:00)
 * or pick days from a calendar on the left, search the quick ranges on the right.
 */
export function TimePicker({
  value,
  onChange,
  children,
  align = "end",
  weekStart = 1,
}: {
  value: TimeRange;
  onChange: (next: TimeRange) => void;
  /** The trigger. */
  children: ReactNode;
  align?: "start" | "end";
  weekStart?: 0 | 1;
}) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(value.from);
  const [to, setTo] = useState(value.to);
  const [query, setQuery] = useState("");
  const [calendar, setCalendar] = useState<"from" | "to" | null>(null);
  const [recent, setRecent] = useState<TimeRange[]>([]);
  const [touched, setTouched] = useState(false);
  const search = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setFrom(value.from);
    setTo(value.to);
    setQuery("");
    setCalendar(null);
    setTouched(false);
    setRecent(readRecent());
  }, [open, value.from, value.to]);

  const error = touched ? validateRange({ from, to }) : null;
  const fromMs = parseTime(from);
  const toMs = parseTime(to, { roundUp: true });
  const [month, setMonth] = useCalendarMonth(calendarIso(calendar === "to" ? toMs : fromMs));
  const quick = useMemo(() => fuzzyFilter(QUICK_RANGES, query, (r) => [r.label, r.from]), [query]);
  const zone = useMemo(zoneLabel, []);

  const apply = (range: TimeRange) => {
    const problem = validateRange(range);
    if (problem) {
      setTouched(true);
      return;
    }
    if (!/^now/.test(range.from) || !/^now/.test(range.to)) {
      rememberRecent(range);
    }
    onChange(range);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align={align}
        className="flex w-[600px] flex-col p-0"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          search.current?.focus();
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="flex min-h-0 flex-col sm:flex-row">
          <section
            aria-label="Absolute time range"
            className="flex min-w-0 flex-1 flex-col gap-3 border-b border-[var(--border)] p-3.5 sm:border-b-0 sm:border-r"
          >
            <h3 className="text-[13px] font-semibold">Absolute time range</h3>
            <TimeField
              label="From"
              value={from}
              onChange={(v) => setFrom(v)}
              onSubmit={() => apply({ from, to })}
              invalid={touched && parseTime(from) === null}
              calendarOpen={calendar === "from"}
              onCalendar={() => setCalendar((c) => (c ? null : "from"))}
            />
            <TimeField
              label="To"
              value={to}
              onChange={(v) => setTo(v)}
              onSubmit={() => apply({ from, to })}
              invalid={touched && parseTime(to, { roundUp: true }) === null}
              calendarOpen={calendar === "to"}
              onCalendar={() => setCalendar((c) => (c ? null : "to"))}
            />
            {calendar ? (
              <div className="rounded-[10px] p-1.5 shadow-[inset_0_0_0_1px_var(--border)]">
                <Calendar
                  selected={calendarIso(fromMs)}
                  rangeEnd={calendarIso(toMs)}
                  month={month}
                  onMonthChange={setMonth}
                  weekStart={weekStart}
                  onSelect={({ y, m, d }) => {
                    const start = new Date(y, m - 1, d).getTime();
                    // First click picks the start, the next the end, as in Grafana.
                    if (calendar === "from") {
                      setFrom(formatAbsolute(start));
                      if (toMs === null || toMs < start)
                        setTo(formatAbsolute(start + 86_400_000 - 1000));
                      setCalendar("to");
                    } else {
                      const end = new Date(y, m - 1, d, 23, 59, 59).getTime();
                      if (fromMs !== null && end < fromMs) {
                        setFrom(formatAbsolute(start));
                        setTo(formatAbsolute(end));
                      } else setTo(formatAbsolute(end));
                      setCalendar(null);
                    }
                  }}
                />
              </div>
            ) : null}
            {error ? (
              <p role="alert" className="text-[12px] text-[var(--danger)]">
                {error}
              </p>
            ) : null}
            <Button
              variant="primary"
              size="md"
              className="w-fit"
              onClick={() => apply({ from, to })}
            >
              Apply time range
            </Button>
            {recent.length && !calendar ? (
              <div className="mt-auto flex flex-col gap-0.5 pt-2">
                <h4 className="px-0.5 pb-1 text-[12px] font-medium text-[var(--text-secondary)]">
                  Recently used absolute ranges
                </h4>
                {recent.map((r) => (
                  <button
                    key={`${r.from}|${r.to}`}
                    type="button"
                    onClick={() => apply(r)}
                    className="easel-hover truncate rounded-[6px] px-1.5 py-1 text-left text-[13px] tabular-nums hover:bg-[var(--bg-hover)]"
                  >
                    {describeRange(r)}
                  </button>
                ))}
              </div>
            ) : null}
          </section>
          <section aria-label="Quick ranges" className="flex w-full min-w-0 flex-col sm:w-[230px]">
            <div className="p-2">
              <div className="flex h-8 items-center gap-2 rounded-[8px] bg-[var(--bg-input)] px-2 shadow-[inset_0_0_0_1px_var(--border)] focus-within:shadow-[var(--shadow-focus)]">
                <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" />
                <input
                  data-bare
                  ref={search}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter" && quick[0]) apply(quick[0]);
                  }}
                  placeholder="Search quick ranges"
                  aria-label="Search quick ranges"
                  className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-[var(--text-tertiary)]"
                />
              </div>
            </div>
            <div className="easel-scroll max-h-[300px] overflow-y-auto px-1.5 pb-1.5 sm:max-h-[340px]">
              {quick.map((r) => {
                const active = r.from === value.from && r.to === value.to;
                return (
                  <button
                    key={r.label}
                    type="button"
                    onClick={() => apply(r)}
                    className={cn(
                      "easel-hover flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[13px] hover:bg-[var(--bg-hover)]",
                      active && "bg-[var(--accent-bg)] text-[var(--accent)]",
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">{r.label}</span>
                    {active ? <Check size={13} className="shrink-0" /> : null}
                  </button>
                );
              })}
              {!quick.length ? (
                <p className="px-2 py-3 text-[13px] text-[var(--text-tertiary)]">
                  No quick ranges match
                </p>
              ) : null}
            </div>
          </section>
        </div>
        <footer className="flex items-center gap-2 border-t border-[var(--border)] px-3.5 py-2 text-[12px] text-[var(--text-secondary)]">
          <span className="font-medium text-[var(--text-primary)]">Browser time</span>
          <span className="truncate">{zone.name}</span>
          <span className="ml-auto tabular-nums">{zone.offset}</span>
        </footer>
      </PopoverContent>
    </Popover>
  );
}
