/**
 * Grafana-style time ranges: `now`, `now-7d`, `now-1d/d` (rounded to the day), absolute
 * `2026-10-24 19:13:45` or ISO times, and epoch milliseconds. Ranges are stored as the raw
 * strings, so a relative range keeps moving with the clock and an absolute one stays put.
 */

export type TimeRange = { from: string; to: string };

const UNIT_MS: Record<string, number> = {
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 7 * 86_400_000,
};

const CALENDAR_UNITS = new Set(["M", "y"]);

/** Rounds down (or, for the end of a range, up to the last millisecond) to a calendar unit. */
function roundTo(date: Date, unit: string, roundUp: boolean, weekStart: 0 | 1): Date {
  const d = new Date(date);
  switch (unit) {
    case "y":
      d.setMonth(0, 1);
      d.setHours(0, 0, 0, 0);
      if (roundUp) d.setFullYear(d.getFullYear() + 1);
      break;
    case "M":
      d.setDate(1);
      d.setHours(0, 0, 0, 0);
      if (roundUp) d.setMonth(d.getMonth() + 1);
      break;
    case "w": {
      const back = (d.getDay() - weekStart + 7) % 7;
      d.setDate(d.getDate() - back);
      d.setHours(0, 0, 0, 0);
      if (roundUp) d.setDate(d.getDate() + 7);
      break;
    }
    case "d":
      d.setHours(0, 0, 0, 0);
      if (roundUp) d.setDate(d.getDate() + 1);
      break;
    case "h":
      d.setMinutes(0, 0, 0);
      if (roundUp) d.setHours(d.getHours() + 1);
      break;
    case "m":
      d.setSeconds(0, 0);
      if (roundUp) d.setMinutes(d.getMinutes() + 1);
      break;
    case "s":
      d.setMilliseconds(0);
      if (roundUp) d.setSeconds(d.getSeconds() + 1);
      break;
    default:
      return d;
  }
  if (roundUp) d.setMilliseconds(d.getMilliseconds() - 1);
  return d;
}

const RELATIVE = /^now((?:[+-]\d+[smhdwMy])*)(?:\/([smhdwMy]))?$/;
const ABSOLUTE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;

export const isRelative = (raw: string) => RELATIVE.test(raw.trim());

/**
 * Turns one end of a range into epoch milliseconds, or null when it isn't valid.
 * `roundUp` is for the `to` end, so `now/d` there means the end of today.
 */
export function parseTime(
  raw: string,
  options: { now?: number; roundUp?: boolean; weekStart?: 0 | 1 } = {},
): number | null {
  const text = raw.trim();
  if (!text) return null;
  const now = options.now ?? Date.now();
  const relative = RELATIVE.exec(text);
  if (relative) {
    let date = new Date(now);
    for (const [, sign, amount, unit] of relative[1]!.matchAll(/([+-])(\d+)([smhdwMy])/g)) {
      const n = Number(amount) * (sign === "-" ? -1 : 1);
      if (CALENDAR_UNITS.has(unit!)) {
        date = new Date(date);
        if (unit === "M") date.setMonth(date.getMonth() + n);
        else date.setFullYear(date.getFullYear() + n);
      } else date = new Date(date.getTime() + n * UNIT_MS[unit!]!);
    }
    if (relative[2]) date = roundTo(date, relative[2], !!options.roundUp, options.weekStart ?? 1);
    return date.getTime();
  }
  if (/^\d{10,13}$/.test(text)) return Number(text.length === 10 ? `${text}000` : text);
  const absolute = ABSOLUTE.exec(text);
  if (absolute) {
    const [, y, mo, d, hh = "0", mm = "0", ss = "0"] = absolute;
    const date = new Date(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mm), Number(ss));
    // A bare date as the end of a range means the end of that day.
    if (!absolute[4] && options.roundUp) date.setHours(23, 59, 59, 999);
    return Number.isNaN(date.getTime()) ? null : date.getTime();
  }
  const iso = Date.parse(text);
  return Number.isNaN(iso) ? null : iso;
}

export type ResolvedRange = { from: number; to: number };

export function resolveRange(
  range: TimeRange,
  options: { now?: number; weekStart?: 0 | 1 } = {},
): ResolvedRange | null {
  const from = parseTime(range.from, options);
  const to = parseTime(range.to, { ...options, roundUp: true });
  if (from === null || to === null || from >= to) return null;
  return { from, to };
}

export function validateRange(range: TimeRange): string | null {
  if (parseTime(range.from) === null) return "“From” isn’t a time Easel understands";
  if (parseTime(range.to, { roundUp: true }) === null) return "“To” isn’t a time Easel understands";
  if (!resolveRange(range)) return "“From” has to be before “To”";
  return null;
}

export const QUICK_RANGES: { from: string; to: string; label: string }[] = [
  { from: "now-5m", to: "now", label: "Last 5 minutes" },
  { from: "now-15m", to: "now", label: "Last 15 minutes" },
  { from: "now-30m", to: "now", label: "Last 30 minutes" },
  { from: "now-1h", to: "now", label: "Last 1 hour" },
  { from: "now-3h", to: "now", label: "Last 3 hours" },
  { from: "now-6h", to: "now", label: "Last 6 hours" },
  { from: "now-12h", to: "now", label: "Last 12 hours" },
  { from: "now-24h", to: "now", label: "Last 24 hours" },
  { from: "now-2d", to: "now", label: "Last 2 days" },
  { from: "now-7d", to: "now", label: "Last 7 days" },
  { from: "now-30d", to: "now", label: "Last 30 days" },
  { from: "now-90d", to: "now", label: "Last 90 days" },
  { from: "now-6M", to: "now", label: "Last 6 months" },
  { from: "now-1y", to: "now", label: "Last 1 year" },
  { from: "now-2y", to: "now", label: "Last 2 years" },
  { from: "now/d", to: "now/d", label: "Today" },
  { from: "now/d", to: "now", label: "Today so far" },
  { from: "now-1d/d", to: "now-1d/d", label: "Yesterday" },
  { from: "now/w", to: "now/w", label: "This week" },
  { from: "now/w", to: "now", label: "This week so far" },
  { from: "now-1w/w", to: "now-1w/w", label: "Previous week" },
  { from: "now/M", to: "now/M", label: "This month" },
  { from: "now/M", to: "now", label: "This month so far" },
  { from: "now-1M/M", to: "now-1M/M", label: "Previous month" },
  { from: "now/y", to: "now/y", label: "This year" },
  { from: "now/y", to: "now", label: "This year so far" },
  { from: "now-1y/y", to: "now-1y/y", label: "Previous year" },
];

export const DEFAULT_RANGE: TimeRange = { from: "now-6h", to: "now" };

const pad = (n: number) => String(n).padStart(2, "0");

/** The way Grafana writes an absolute time in its inputs: local, to the second. */
export function formatAbsolute(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** "Last 6 hours", "now-90m to now", or the two absolute times. */
export function describeRange(range: TimeRange): string {
  const quick = QUICK_RANGES.find((q) => q.from === range.from && q.to === range.to);
  if (quick) return quick.label;
  const lastN = /^now-(\d+)([smhdwMy])$/.exec(range.from);
  if (lastN && range.to === "now") {
    const names: Record<string, string> = {
      s: "second",
      m: "minute",
      h: "hour",
      d: "day",
      w: "week",
      M: "month",
      y: "year",
    };
    const n = Number(lastN[1]);
    return `Last ${n} ${names[lastN[2]!]}${n === 1 ? "" : "s"}`;
  }
  const show = (raw: string, roundUp: boolean) => {
    if (isRelative(raw)) return raw;
    const ms = parseTime(raw, { roundUp });
    return ms === null ? raw : formatAbsolute(ms);
  };
  return `${show(range.from, false)} to ${show(range.to, true)}`;
}

/** A short label for tight spaces such as a block header: "6h", "Today", "Oct 24 – Oct 25". */
export function shortRange(range: TimeRange): string {
  const lastN = /^now-(\d+[smhdwMy])$/.exec(range.from);
  if (lastN && range.to === "now") return lastN[1]!;
  const quick = QUICK_RANGES.find((q) => q.from === range.from && q.to === range.to);
  if (quick) return quick.label;
  const resolved = resolveRange(range);
  if (!resolved) return describeRange(range);
  const fmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
  return `${fmt.format(resolved.from)} – ${fmt.format(resolved.to)}`;
}

/** Moves a range by its own length (direction -1 or 1), or widens it to twice its length. */
export function shiftRange(
  range: TimeRange,
  direction: -1 | 1 | "out",
  now = Date.now(),
): TimeRange {
  const resolved = resolveRange(range, { now });
  if (!resolved) return range;
  const span = resolved.to - resolved.from;
  if (direction === "out") {
    const to = Math.min(now, resolved.to + span / 2);
    return {
      from: formatAbsolute(to - span * 2),
      to: to >= now - 1000 ? "now" : formatAbsolute(to),
    };
  }
  const from = resolved.from + direction * span;
  const to = resolved.to + direction * span;
  // Absolute times drop milliseconds, so "back to the present" can land a moment short of it.
  if (to >= now - 1000) return { from: formatAbsolute(now - span), to: "now" };
  return { from: formatAbsolute(from), to: formatAbsolute(to) };
}

/** Old blocks stored a preset key ("6h"); newer ones a { from, to } pair. */
export function normaliseRange(raw: unknown): TimeRange {
  if (typeof raw === "string" && /^\d+[mhd]$/.test(raw)) return { from: `now-${raw}`, to: "now" };
  if (raw && typeof raw === "object") {
    const { from, to } = raw as Record<string, unknown>;
    if (typeof from === "string" && typeof to === "string") {
      const range = { from: from.slice(0, 40), to: to.slice(0, 40) };
      if (!validateRange(range)) return range;
    }
  }
  return DEFAULT_RANGE;
}
