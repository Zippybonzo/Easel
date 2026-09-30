export const DAY_MS = 86_400_000;

const ALL_DAY_SUFFIX = "T00:00:00.000Z";

export type DateLike = { start?: string | null; end?: string | null; hasTime?: boolean };

export type WallParts = { y: number; m: number; d: number; h: number; mi: number; s: number };

const formatters = new Map<string, Intl.DateTimeFormat | null>();

function formatterFor(tz: string): Intl.DateTimeFormat | null {
  const cached = formatters.get(tz);
  if (cached !== undefined) return cached;
  let fmt: Intl.DateTimeFormat | null = null;
  try {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
  } catch {
    fmt = null;
  }
  formatters.set(tz, fmt);
  return fmt;
}

const utcParts = (ms: number): WallParts => {
  const d = new Date(ms);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth(),
    d: d.getUTCDate(),
    h: d.getUTCHours(),
    mi: d.getUTCMinutes(),
    s: d.getUTCSeconds(),
  };
};

export function wallParts(ms: number, tz?: string | null): WallParts {
  const fmt = tz && tz !== "UTC" ? formatterFor(tz) : null;
  if (!fmt) return utcParts(ms);
  const parts = fmt.formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    y: get("year"),
    m: get("month") - 1,
    d: get("day"),
    h: get("hour") % 24,
    mi: get("minute"),
    s: get("second"),
  };
}

function offsetAt(ms: number, tz?: string | null): number {
  const p = wallParts(ms, tz);
  return Date.UTC(p.y, p.m, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}

export function wallToInstant(p: WallParts, tz?: string | null, millis = 0): number {
  const guess = Date.UTC(p.y, p.m, p.d, p.h, p.mi, p.s, millis);
  const first = guess - offsetAt(guess, tz);
  return guess - offsetAt(first, tz);
}

export function isAllDay(value: DateLike | null | undefined): boolean {
  if (!value?.start) return true;
  if (value.hasTime === false) return true;
  if (value.hasTime === true) return false;
  return value.start.endsWith(ALL_DAY_SUFFIX);
}

export function dayPosition(iso: string, allDay: boolean, tz?: string | null): number {
  const ms = Date.parse(iso);
  if (allDay) return Math.floor(ms / DAY_MS);
  const p = wallParts(ms, tz);
  return Date.UTC(p.y, p.m, p.d) / DAY_MS + (p.h * 3600 + p.mi * 60 + p.s) / 86400;
}

export function shiftIso(iso: string, allDay: boolean, days: number, tz?: string | null): string {
  const ms = Date.parse(iso);
  if (!days) return new Date(ms).toISOString();
  if (allDay) return new Date(ms + days * DAY_MS).toISOString();
  const p = wallParts(ms, tz);
  const millis = ((ms % 1000) + 1000) % 1000;
  return new Date(wallToInstant({ ...p, d: p.d + days }, tz, millis)).toISOString();
}

export const isoForDay = (day: number) => new Date(day * DAY_MS).toISOString();

export const todayDay = (now: Date, tz?: string | null) =>
  Math.floor(dayPosition(now.toISOString(), false, tz));

export const nowPosition = (now: Date, tz?: string | null) =>
  dayPosition(now.toISOString(), false, tz);

export const weekday = (day: number) => (((day + 4) % 7) + 7) % 7;

export const isWeekend = (day: number) => {
  const w = weekday(day);
  return w === 0 || w === 6;
};

export const startOfWeek = (day: number, weekStart: 0 | 1) =>
  day - ((weekday(day) - weekStart + 7) % 7);

const ymd = (day: number) => {
  const d = new Date(day * DAY_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() };
};

export const dayOf = (y: number, m: number, d = 1) => Math.round(Date.UTC(y, m, d) / DAY_MS);

export const dateOfDay = ymd;

export const startOfMonth = (day: number) => {
  const p = ymd(day);
  return dayOf(p.y, p.m, 1);
};

export const addMonths = (day: number, months: number) => {
  const p = ymd(day);
  return dayOf(p.y, p.m + months, 1);
};

export const startOfQuarter = (day: number) => {
  const p = ymd(day);
  return dayOf(p.y, p.m - (p.m % 3), 1);
};

export const startOfYear = (day: number) => dayOf(ymd(day).y, 0, 1);

export function isoWeekNumber(day: number): number {
  const thursday = day - ((weekday(day) + 6) % 7) + 3;
  const yearStart = dayOf(ymd(thursday).y, 0, 1);
  return Math.floor((thursday - yearStart) / 7) + 1;
}
