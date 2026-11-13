import { type DateOrder, parseDateInput, parseTimeInput } from "@/ui/date-picker";

export type DateSuggestion = {
  key: string;
  title: string;
  subtitle: string;
  date: string;
  reminder: string;
};

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const SHORT_MONTHS = MONTHS.map((m) => `${m[0]!.toUpperCase()}${m.slice(1, 3)}`);
const LONG_MONTHS = MONTHS.map((m) => `${m[0]!.toUpperCase()}${m.slice(1)}`);
const REMINDER_HOUR = 9;

const pad = (n: number) => String(n).padStart(2, "0");

export const isoDay = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function parseIsoDay(value: string | null | undefined): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? "");
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const addMonths = (d: Date, n: number) => {
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  return new Date(target.getFullYear(), target.getMonth(), Math.min(d.getDate(), last));
};

const weekdayIndex = (word: string): number => {
  const w = word.toLowerCase();
  if (w.length < 3) return -1;
  return WEEKDAYS.findIndex((day) => day.startsWith(w));
};

const monthIndex = (word: string): number => {
  const w = word.toLowerCase().replace(/\.$/, "");
  if (w.length < 3) return -1;
  return MONTHS.findIndex((m) => m.startsWith(w));
};

function upcoming(today: Date, weekday: number, includeToday: boolean): Date {
  let delta = (weekday - today.getDay() + 7) % 7;
  if (delta === 0 && !includeToday) delta = 7;
  return addDays(today, delta);
}

function inNextWeek(today: Date, weekday: number): Date {
  const monday = addDays(today, -((today.getDay() + 6) % 7));
  return addDays(monday, 7 + ((weekday + 6) % 7));
}

const UNIT_DAYS: Record<string, number> = { day: 1, week: 7 };

function relative(amount: number, unit: string, today: Date): Date | null {
  const u = unit.replace(/s$/, "");
  if (u === "month") return addMonths(today, amount);
  if (u === "year") return addMonths(today, amount * 12);
  const days = UNIT_DAYS[u];
  return days === undefined ? null : addDays(today, amount * days);
}

/** `order` reads numeric dates ("3/12/2026") the way a database's locale writes them. */
export function parseNaturalDate(
  input: string,
  now: Date = new Date(),
  order?: DateOrder,
): Date | null {
  const text = input.trim().toLowerCase().replace(/[,]+/g, " ").replace(/\s+/g, " ");
  if (!text) return null;
  const today = startOfDay(now);

  if (text === "today" || text === "now" || text === "tod") return today;
  if (text === "tomorrow" || text === "tmr" || text === "tom") return addDays(today, 1);
  if (text === "yesterday") return addDays(today, -1);
  if (text === "next week") return inNextWeek(today, 1);
  if (text === "next month") return new Date(today.getFullYear(), today.getMonth() + 1, 1);
  if (text === "next year") return new Date(today.getFullYear() + 1, 0, 1);

  const inMatch = /^in (\d{1,3}) (day|days|week|weeks|month|months|year|years)$/.exec(text);
  if (inMatch) return relative(Number(inMatch[1]), inMatch[2]!, today);
  const agoMatch = /^(\d{1,3}) (day|days|week|weeks|month|months|year|years) ago$/.exec(text);
  if (agoMatch) return relative(-Number(agoMatch[1]), agoMatch[2]!, today);

  const weekday = /^(next |this |last )?([a-z]+)$/.exec(text);
  if (weekday) {
    const index = weekdayIndex(weekday[2]!);
    if (index >= 0) {
      if (weekday[1] === "last ") {
        const back = (today.getDay() - index + 7) % 7 || 7;
        return addDays(today, -back);
      }
      if (weekday[1] === "next ") return inNextWeek(today, index);
      return upcoming(today, index, weekday[1] === "this ");
    }
  }

  const absolute = parseDateInput(text, order);
  if (absolute) return new Date(absolute.y, absolute.m - 1, absolute.d);

  const dayMonth = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+\.?)(?: (\d{4}))?$/.exec(text);
  const monthDay = /^([a-z]+\.?) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(text);
  const parts = dayMonth
    ? { day: Number(dayMonth[1]), month: monthIndex(dayMonth[2]!), year: dayMonth[3] }
    : monthDay
      ? { day: Number(monthDay[2]), month: monthIndex(monthDay[1]!), year: monthDay[3] }
      : null;
  if (parts && parts.month >= 0 && parts.day >= 1 && parts.day <= 31) {
    const year = parts.year ? Number(parts.year) : today.getFullYear();
    let date = new Date(year, parts.month, parts.day);
    if (date.getMonth() !== parts.month) return null;
    if (!parts.year && date < today) date = new Date(year + 1, parts.month, parts.day);
    return date;
  }
  return null;
}

export function formatLongDate(date: Date): string {
  return `${LONG_MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}

export function formatMentionDate(value: string, now: Date = new Date()): string {
  const date = parseIsoDay(value);
  if (!date) return "Invalid date";
  const diff = Math.round((date.getTime() - startOfDay(now).getTime()) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  if (date.getFullYear() === now.getFullYear())
    return `${SHORT_MONTHS[date.getMonth()]} ${date.getDate()}`;
  return `${SHORT_MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}

export function reminderAt(day: string, hour = REMINDER_HOUR, minute = 0): string {
  const date = parseIsoDay(day);
  if (!date) return "";
  date.setHours(hour, minute, 0, 0);
  return date.toISOString();
}

export function formatReminderTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const h = date.getHours();
  const suffix = h >= 12 ? "PM" : "AM";
  return `${h % 12 || 12}:${pad(date.getMinutes())} ${suffix}`;
}

const suggestion = (key: string, title: string, date: Date, reminder: string): DateSuggestion => ({
  key,
  title,
  subtitle: formatLongDate(date),
  date: isoDay(date),
  reminder,
});

function splitTime(text: string): { rest: string; time: { hh: number; mm: number } | null } {
  const match = /^(.*?)(?:\s+at)?\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)$/.exec(text);
  if (match && /\d/.test(match[2]!) && (/[:apm]/.test(match[2]!) || / at /.test(` ${text} `))) {
    const time = parseTimeInput(match[2]!);
    if (time) return { rest: match[1]!.trim(), time };
  }
  return { rest: text, time: null };
}

export function dateSuggestions(query: string, now: Date = new Date()): DateSuggestion[] {
  const text = query.trim().toLowerCase();
  const today = startOfDay(now);
  const remindMatch = /^(?:remind(?:\s+me)?)(?:\s+(.*))?$/.exec(text);

  if (remindMatch) {
    const { rest, time } = splitTime(remindMatch[1]?.trim() ?? "");
    const date = rest ? parseNaturalDate(rest, now) : today;
    if (!date) return [];
    const day = isoDay(date);
    const at = reminderAt(day, time?.hh ?? REMINDER_HOUR, time?.mm ?? 0);
    return [
      {
        key: `remind:${day}`,
        title: `Remind me ${rest ? rest : "today"} ${formatReminderTime(at)}`,
        subtitle: formatLongDate(date),
        date: day,
        reminder: at,
      },
    ];
  }

  if (!text) {
    return [
      suggestion("today", "Today", today, ""),
      suggestion("tomorrow", "Tomorrow", addDays(today, 1), ""),
      suggestion(
        "remind",
        `Remind me tomorrow ${REMINDER_HOUR}:00 AM`,
        addDays(today, 1),
        reminderAt(isoDay(addDays(today, 1))),
      ),
    ];
  }

  const presets: [string, string, Date][] = [
    ["today", "Today", today],
    ["tomorrow", "Tomorrow", addDays(today, 1)],
    ["yesterday", "Yesterday", addDays(today, -1)],
    ["next monday", "Next Monday", inNextWeek(today, 1)],
  ];
  const out: DateSuggestion[] = presets
    .filter(([word]) => text.length >= 2 && word.startsWith(text))
    .map(([word, title, date]) => suggestion(word, title, date, ""));

  const parsed = parseNaturalDate(text, now);
  if (parsed && !out.some((s) => s.date === isoDay(parsed)))
    out.unshift(suggestion(`parsed:${isoDay(parsed)}`, formatLongDate(parsed), parsed, ""));
  return out;
}

/**
 * "@remind me next friday" is typed a letter at a time, and the words in between ("next",
 * "in 3") are no date yet, so nothing matches and BlockNote closes the menu a few letters in.
 * A reminder query with no date yet gets this line of guidance instead, which keeps it open.
 */
export const REMINDER_HINT = "Add a day, like friday, next week or in 3 days";

export function needsReminderHint(query: string, shown: number): boolean {
  return shown === 0 && /^remind\b/i.test(query.trim());
}
