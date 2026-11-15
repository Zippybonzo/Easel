import type { AgentTrigger } from "../../db/schema";

/**
 * When a scheduled agent runs next.
 *
 * `next_run_at` is computed whenever an agent is saved or has run, so the hourly cron finds due
 * agents with one indexed read instead of evaluating every agent. Times are wall-clock times in
 * the trigger's timezone, so "9:00 on Mondays" stays 9:00 across daylight saving changes.
 */

export type ScheduleTrigger = Extract<AgentTrigger, { type: "schedule" }>;
export type WatchTrigger = Extract<AgentTrigger, { type: "watch" }>;

/**
 * An hourly or daily watch is a schedule that gathers a digest instead of running a prompt, so
 * it rides the same `next_run_at` and the same hourly cron. A "soon" watch has no schedule: it
 * is started by the edits themselves (see events.ts).
 */
export function watchSchedule(t: WatchTrigger): ScheduleTrigger | null {
  if (t.cadence === "soon") return null;
  return {
    id: t.id,
    type: "schedule",
    every: t.cadence === "hourly" ? "hour" : "day",
    hour: t.hour,
    timezone: t.timezone,
  };
}

export const DEFAULT_SCHEDULE_HOUR = 9;
const HOUR_MS = 3_600_000;

const formatters = new Map<string, Intl.DateTimeFormat>();

export function validTimezone(tz: string | undefined | null): tz is string {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function formatterFor(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(tz, f);
  }
  return f;
}

export type LocalParts = {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  weekday: number; // 0 = Sunday
};

/** The wall-clock time at an instant in a timezone. */
export function localParts(ms: number, tz: string): LocalParts {
  const out: Record<string, number> = {};
  for (const p of formatterFor(tz).formatToParts(new Date(ms)))
    if (p.type !== "literal") out[p.type] = Number(p.value);
  const date = Date.UTC(out.year!, out.month! - 1, out.day!);
  return {
    year: out.year!,
    month: out.month!,
    day: out.day!,
    hour: out.hour === 24 ? 0 : out.hour!,
    minute: out.minute!,
    weekday: new Date(date).getUTCDay(),
  };
}

/** Offset of the timezone from UTC at an instant, in milliseconds. */
function offsetAt(ms: number, tz: string): number {
  const p = localParts(ms, tz);
  const asUtc = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    p.hour,
    p.minute,
    new Date(ms).getUTCSeconds(),
  );
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * The instant a wall-clock time happens in a timezone. A time that does not exist (the hour
 * skipped when clocks go forward) resolves to the same wall time on the new offset, i.e. an hour
 * later; a time that happens twice resolves to its first occurrence.
 *
 * The offsets on either side of any change nearby are tried in turn rather than guessing from
 * one: a guess made on the wrong side of a change lands an hour early in zones east of UTC.
 */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  tz: string,
): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const before = offsetAt(guess - 24 * HOUR_MS, tz);
  const after = offsetAt(guess + 24 * HOUR_MS, tz);
  const candidates = [...new Set([guess - before, guess - after])].filter(
    (t) => offsetAt(t, tz) === guess - t,
  );
  // Two candidates: the wall time happens twice, take the first. None: it falls in the gap, and
  // the later reading of it is the same wall time on the new offset.
  if (candidates.length) return Math.min(...candidates);
  return Math.max(guess - before, guess - after);
}

const daysInMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

const clamp = (n: number | undefined, lo: number, hi: number, fallback: number) =>
  typeof n === "number" && Number.isFinite(n)
    ? Math.min(hi, Math.max(lo, Math.trunc(n)))
    : fallback;

/** The first time after `from` this schedule fires, as an ISO string. */
export function nextScheduleRun(
  trigger: ScheduleTrigger,
  from: Date | number = new Date(),
): string {
  const fromMs = typeof from === "number" ? from : from.getTime();
  const tz = validTimezone(trigger.timezone) ? trigger.timezone : "UTC";
  const hour = clamp(trigger.hour, 0, 23, DEFAULT_SCHEDULE_HOUR);

  if (trigger.every === "hour") {
    return new Date((Math.floor(fromMs / HOUR_MS) + 1) * HOUR_MS).toISOString();
  }

  const start = localParts(fromMs, tz);
  if (trigger.every === "day" || trigger.every === "weekday" || trigger.every === "week") {
    const weekday = clamp(trigger.weekday, 0, 6, 1);
    for (let i = 0; i < 9; i++) {
      // Calendar arithmetic on the wall-clock date, so a DST change cannot skip or repeat a day.
      const d = new Date(Date.UTC(start.year, start.month - 1, start.day + i));
      if (trigger.every === "week" && d.getUTCDay() !== weekday) continue;
      if (trigger.every === "weekday" && (d.getUTCDay() === 0 || d.getUTCDay() === 6)) continue;
      const at = zonedTimeToUtc(
        d.getUTCFullYear(),
        d.getUTCMonth() + 1,
        d.getUTCDate(),
        hour,
        0,
        tz,
      );
      if (at > fromMs) return new Date(at).toISOString();
    }
  }

  const day = clamp(trigger.day, 1, 31, 1);
  for (let i = 0; i < 14; i++) {
    const d = new Date(Date.UTC(start.year, start.month - 1 + i, 1));
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const at = zonedTimeToUtc(y, m, Math.min(day, daysInMonth(y, m)), hour, 0, tz);
    if (at > fromMs) return new Date(at).toISOString();
  }
  // Unreachable for a valid trigger; a day from now keeps a malformed one from spinning.
  return new Date(fromMs + 24 * HOUR_MS).toISOString();
}

/** The earliest next run across an agent's schedule triggers, or null when it has none. */
export function nextRunFor(
  triggers: AgentTrigger[],
  from: Date | number = new Date(),
): string | null {
  let best: string | null = null;
  for (const trigger of triggers) {
    const t = trigger.type === "watch" ? watchSchedule(trigger) : trigger;
    if (t?.type !== "schedule") continue;
    const at = nextScheduleRun(t, from);
    if (!best || at < best) best = at;
  }
  return best;
}

/** The schedule trigger whose first occurrence after the instant before is exactly `scheduledFor`. */
export function exactScheduleAt(
  triggers: AgentTrigger[],
  scheduledFor: string,
): ScheduleTrigger | null {
  const at = new Date(scheduledFor).getTime();
  return (
    triggers.find(
      (t): t is ScheduleTrigger =>
        t.type === "schedule" && new Date(nextScheduleRun(t, at - 1)).getTime() === at,
    ) ?? null
  );
}

/** The hourly and daily watches that are due at `scheduledFor`. */
export function watchesDueAt(triggers: AgentTrigger[], scheduledFor: string): WatchTrigger[] {
  const at = new Date(scheduledFor).getTime();
  return triggers.filter((t): t is WatchTrigger => {
    if (t.type !== "watch") return false;
    const schedule = watchSchedule(t);
    return !!schedule && new Date(nextScheduleRun(schedule, at - 1)).getTime() === at;
  });
}

/** Which schedule trigger produced `scheduledFor` (its first occurrence after the instant before). */
export function triggerDueAt(
  triggers: AgentTrigger[],
  scheduledFor: string,
): ScheduleTrigger | null {
  const schedules = triggers.filter((t): t is ScheduleTrigger => t.type === "schedule");
  return exactScheduleAt(triggers, scheduledFor) ?? schedules[0] ?? null;
}

/**
 * The time zone a background run should call "today": the one on its own schedule, or failing
 * that the first schedule the agent has. Agents with no schedule have none, and read as UTC.
 */
export function scheduleZoneOf(
  triggers: AgentTrigger[],
  prefer?: ScheduleTrigger | null,
): string | null {
  if (prefer && validTimezone(prefer.timezone)) return prefer.timezone;
  for (const t of triggers)
    if ((t.type === "schedule" || t.type === "watch") && validTimezone(t.timezone))
      return t.timezone;
  return null;
}
