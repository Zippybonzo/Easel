"use client";

import { cn } from "@/lib/cn";
import { ChevronLeft, ChevronRight } from "@/ui/icons";
import { useEffect, useMemo, useState } from "react";
import { iconButtonSmClass } from "./button";
import { Tooltip } from "./tooltip";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];
const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const pad = (n: number) => String(n).padStart(2, "0");

// The small icon button is drawn for hover-revealed controls; these two are always on show.
const navButtonClass = cn(iconButtonSmClass, "text-[var(--text-tertiary)]");

export type DateParts = { y: number; m: number; d: number; hh: number; mm: number };

export function partsOf(iso: string | null | undefined): DateParts | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return {
    y: date.getUTCFullYear(),
    m: date.getUTCMonth() + 1,
    d: date.getUTCDate(),
    hh: date.getUTCHours(),
    mm: date.getUTCMinutes(),
  };
}

export function isoFrom(parts: DateParts): string {
  return new Date(Date.UTC(parts.y, parts.m - 1, parts.d, parts.hh, parts.mm)).toISOString();
}

export type DateOrder = "dmy" | "mdy" | "ymd";

export function formatDateInput(iso: string | null | undefined, order: DateOrder = "dmy"): string {
  const parts = partsOf(iso);
  if (!parts) return "";
  if (order === "mdy") return `${pad(parts.m)}/${pad(parts.d)}/${parts.y}`;
  if (order === "ymd") return `${parts.y}/${pad(parts.m)}/${pad(parts.d)}`;
  return `${pad(parts.d)}/${pad(parts.m)}/${parts.y}`;
}

export function formatTimeInput(iso: string | null | undefined, twelveHour = false): string {
  const parts = partsOf(iso);
  if (!parts) return "";
  if (twelveHour)
    return `${((parts.hh + 11) % 12) + 1}:${pad(parts.mm)} ${parts.hh < 12 ? "AM" : "PM"}`;
  return `${pad(parts.hh)}:${pad(parts.mm)}`;
}

function valid(y: number, m: number, d: number): { y: number; m: number; d: number } | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d)
    return null;
  return { y, m, d };
}

function monthFromName(name: string): number | null {
  const lower = name.toLowerCase().slice(0, 3);
  const index = MONTHS.findIndex((m) => m.toLowerCase().startsWith(lower));
  return index < 0 ? null : index + 1;
}

export function parseDateInput(
  input: string,
  order: DateOrder = "dmy",
): { y: number; m: number; d: number } | null {
  const text = input.trim();
  if (!text) return null;

  const dmy = /^(\d{1,2})\s*[/.\-\s]\s*(\d{1,2})\s*[/.\-\s]\s*(\d{4})$/.exec(text);
  if (dmy)
    return order === "mdy"
      ? valid(Number(dmy[3]), Number(dmy[1]), Number(dmy[2]))
      : valid(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));

  const ymd = /^(\d{4})\s*[/.\-]\s*(\d{1,2})\s*[/.\-]\s*(\d{1,2})$/.exec(text);
  if (ymd) return valid(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));

  const dayFirst = /^(\d{1,2})\s+([A-Za-z]{3,})\.?,?\s+(\d{4})$/.exec(text);
  if (dayFirst) {
    const month = monthFromName(dayFirst[2]!);
    if (month) return valid(Number(dayFirst[3]), month, Number(dayFirst[1]));
  }

  const monthFirst = /^([A-Za-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(text);
  if (monthFirst) {
    const month = monthFromName(monthFirst[1]!);
    if (month) return valid(Number(monthFirst[3]), month, Number(monthFirst[2]));
  }

  return null;
}

export function parseTimeInput(input: string): { hh: number; mm: number } | null {
  const text = input.trim().toLowerCase();
  if (!text) return null;
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/.exec(text);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3]?.[0];
  if (meridiem && (hours < 1 || hours > 12)) return null;
  if (meridiem === "p" && hours < 12) hours += 12;
  if (meridiem === "a" && hours === 12) hours = 0;
  if (hours > 23 || minutes > 59) return null;
  return { hh: hours, mm: minutes };
}

const dayKeyOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

export function useCalendarMonth(anchor: string | null | undefined) {
  const [month, setMonth] = useState(() => {
    const parts = partsOf(anchor);
    if (parts) return { y: parts.y, m: parts.m };
    const now = new Date();
    return { y: now.getUTCFullYear(), m: now.getUTCMonth() + 1 };
  });

  useEffect(() => {
    const parts = partsOf(anchor);
    if (parts) setMonth({ y: parts.y, m: parts.m });
  }, [anchor]);

  return [month, setMonth] as const;
}

export function Calendar({
  selected,
  rangeEnd,
  onSelect,
  month,
  onMonthChange,
  weekStart = 1,
}: {
  selected?: string | null;
  rangeEnd?: string | null;
  onSelect: (parts: { y: number; m: number; d: number }) => void;
  month: { y: number; m: number };
  onMonthChange: (next: { y: number; m: number }) => void;
  /** 0 starts weeks on Sunday, 1 on Monday. */
  weekStart?: 0 | 1;
}) {
  const today = useMemo(() => {
    const now = new Date();
    return dayKeyOf(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate());
  }, []);

  const startParts = partsOf(selected);
  const endParts = partsOf(rangeEnd);
  const selectedKey = startParts ? dayKeyOf(startParts.y, startParts.m, startParts.d) : null;
  const endKey = endParts ? dayKeyOf(endParts.y, endParts.m, endParts.d) : null;

  const offset = (new Date(Date.UTC(month.y, month.m - 1, 1)).getUTCDay() - weekStart + 7) % 7;
  const weekdays = WEEKDAYS.map((_, i) => (i + weekStart) % 7);
  const hasRange = !!selectedKey && !!endKey && endKey > selectedKey;
  const days = Array.from({ length: 42 }, (_, i) => {
    const date = new Date(Date.UTC(month.y, month.m - 1, 1 - offset + i));
    return {
      y: date.getUTCFullYear(),
      m: date.getUTCMonth() + 1,
      d: date.getUTCDate(),
      inMonth: date.getUTCMonth() === month.m - 1,
    };
  });

  const shift = (delta: number) => {
    const next = new Date(Date.UTC(month.y, month.m - 1 + delta, 1));
    onMonthChange({ y: next.getUTCFullYear(), m: next.getUTCMonth() + 1 });
  };

  return (
    <div>
      <div className="mb-1 flex h-7 items-center justify-between pl-1.5">
        <span className="text-[14px] font-medium tabular-nums" aria-live="polite">
          {MONTHS[month.m - 1]} {month.y}
        </span>
        <span className="flex items-center gap-0.5">
          <Tooltip label="Previous month">
            <button
              type="button"
              className={navButtonClass}
              onClick={() => shift(-1)}
              aria-label="Previous month"
            >
              <ChevronLeft size={14} />
            </button>
          </Tooltip>
          <Tooltip label="Next month">
            <button
              type="button"
              className={navButtonClass}
              onClick={() => shift(1)}
              aria-label="Next month"
            >
              <ChevronRight size={14} />
            </button>
          </Tooltip>
        </span>
      </div>

      <div className="grid grid-cols-7">
        {weekdays.map((weekday) => (
          <span
            key={weekday}
            title={WEEKDAY_NAMES[weekday]}
            className="flex h-6 items-center justify-center text-[12px] font-medium text-[var(--text-tertiary)]"
          >
            <span aria-hidden>{WEEKDAYS[weekday]}</span>
            <span className="sr-only">{WEEKDAY_NAMES[weekday]}</span>
          </span>
        ))}
        {days.map((day) => {
          const key = dayKeyOf(day.y, day.m, day.d);
          const isStart = key === selectedKey;
          const isEnd = key === endKey;
          const inRange =
            !!selectedKey && !!endKey && key > selectedKey && key < endKey && !isStart && !isEnd;
          return (
            <button
              key={key}
              type="button"
              onClick={() => onSelect({ y: day.y, m: day.m, d: day.d })}
              aria-label={`${day.d} ${MONTHS[day.m - 1]} ${day.y}`}
              aria-pressed={isStart || isEnd}
              aria-current={key === today ? "date" : undefined}
              className={cn(
                "easel-hover flex h-8 items-center justify-center text-[13px] tabular-nums",
                !day.inMonth && "text-[var(--text-tertiary)]",
                inRange && "bg-[var(--accent-bg)] hover:bg-[var(--accent-ring)]",
                (isStart || isEnd) &&
                  "rounded-[8px] bg-[var(--accent-fill)] font-medium text-white hover:bg-[var(--accent-fill-hover)]",
                // The two ends of a range butt up against the tint between them.
                hasRange && isStart && !isEnd && "rounded-r-none",
                hasRange && isEnd && !isStart && "rounded-l-none",
                !isStart &&
                  !isEnd &&
                  !inRange &&
                  "rounded-[8px] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]",
                key === today && !isStart && !isEnd && "font-semibold text-[var(--accent)]",
              )}
            >
              {day.d}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function DateField({
  value,
  placeholder,
  onCommit,
  ariaLabel,
  autoFocus,
}: {
  value: string;
  placeholder: string;
  onCommit: (text: string) => boolean;
  ariaLabel: string;
  autoFocus?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    setDraft(value);
    setInvalid(false);
  }, [value]);

  const commit = () => {
    if (draft.trim() === value.trim()) {
      setInvalid(false);
      return;
    }
    setInvalid(!onCommit(draft));
  };

  return (
    <>
      <input
        aria-label={ariaLabel}
        aria-invalid={invalid}
        autoFocus={autoFocus}
        value={draft}
        placeholder={placeholder}
        onChange={(e) => {
          setDraft(e.target.value);
          setInvalid(false);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
          if (e.key === "Escape") {
            setDraft(value);
            setInvalid(false);
          }
        }}
        className={cn(
          "h-8 w-full rounded-[8px] bg-[var(--bg-input)] px-2 text-[14px] tabular-nums shadow-[inset_0_0_0_1px_var(--border)] outline-none transition-shadow placeholder:text-[var(--text-tertiary)] focus:shadow-[var(--shadow-focus)]",
          invalid &&
            "shadow-[inset_0_0_0_1px_var(--danger)] focus:shadow-[inset_0_0_0_1px_var(--danger)]",
        )}
      />
      {invalid ? (
        <span role="alert" className="mt-1 block px-0.5 text-[12px] text-[var(--danger)]">
          Use {placeholder}
        </span>
      ) : null}
    </>
  );
}
