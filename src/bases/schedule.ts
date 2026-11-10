import type { Schedule } from "./automations";

const HOUR = 3_600_000;

type Parts = { hour: number; dow: number; dom: number; month: number };

function localParts(at: Date, tz: string): Parts {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz || "UTC",
      hour: "numeric",
      hourCycle: "h23",
      weekday: "short",
      day: "numeric",
      month: "numeric",
    });
  } catch {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      hour: "numeric",
      hourCycle: "h23",
      weekday: "short",
      day: "numeric",
      month: "numeric",
    });
  }
  const parts = Object.fromEntries(fmt.formatToParts(at).map((p) => [p.type, p.value]));
  const dows = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return {
    hour: Number(parts.hour) % 24,
    dow: dows.indexOf(String(parts.weekday)),
    dom: Number(parts.day),
    month: Number(parts.month),
  };
}

/** Parses one cron field ("*", "5", "1-5", "*\/2", "1,3,5") into the set of allowed values. */
export function cronField(spec: string, min: number, max: number): Set<number> | null {
  const out = new Set<number>();
  for (const part of spec.split(",")) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part.trim());
    if (!m) return null;
    let lo = min;
    let hi = max;
    if (m[1] !== "*") {
      const [a, b] = m[1]!.split("-").map(Number);
      lo = a!;
      hi = b ?? a!;
    }
    const step = m[2] ? Number(m[2]) : 1;
    if (lo < min || hi > max || lo > hi || step < 1) return null;
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}

export type ParsedCron = {
  hours: Set<number>;
  dom: Set<number>;
  months: Set<number>;
  dow: Set<number>;
  domAny: boolean;
  dowAny: boolean;
};

/** Five-field cron; minutes are accepted but runs happen on the hourly tick. */
export function parseCron(expr: string): ParsedCron | null {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  if (!cronField(fields[0]!, 0, 59)) return null;
  const hours = cronField(fields[1]!, 0, 23);
  const dom = cronField(fields[2]!, 1, 31);
  const months = cronField(fields[3]!, 1, 12);
  const dow = cronField(fields[4]!.replace(/\b7\b/g, "0"), 0, 6);
  if (!hours || !dom || !months || !dow) return null;
  return { hours, dom, months, dow, domAny: fields[2] === "*", dowAny: fields[4] === "*" };
}

/**
 * The next time a schedule is due, strictly after `after`, on an hour boundary. Scheduled
 * automations are picked up by the hourly cron, so an hour is the finest granularity.
 */
export function nextRunAt(schedule: Schedule, after: Date): Date | null {
  const start = Math.floor(after.getTime() / HOUR) * HOUR + HOUR;
  if (schedule.kind === "interval") return new Date(after.getTime() + schedule.hours * HOUR);
  const cron = schedule.kind === "cron" ? parseCron(schedule.expr) : null;
  if (schedule.kind === "cron" && !cron) return null;
  const limit = schedule.kind === "cron" ? 366 * 24 : 8 * 24;
  for (let i = 0; i < limit; i++) {
    const at = new Date(start + i * HOUR);
    const p = localParts(at, schedule.tz);
    if (schedule.kind === "daily" && p.hour === schedule.hour) return at;
    if (schedule.kind === "weekly" && p.hour === schedule.hour && schedule.weekdays.includes(p.dow))
      return at;
    if (cron) {
      if (!cron.hours.has(p.hour) || !cron.months.has(p.month)) continue;
      const domOk = cron.dom.has(p.dom);
      const dowOk = cron.dow.has(p.dow);
      // Standard cron: when both day fields are restricted, either may match.
      const dayOk =
        cron.domAny && cron.dowAny
          ? true
          : cron.domAny
            ? dowOk
            : cron.dowAny
              ? domOk
              : domOk || dowOk;
      if (dayOk) return at;
    }
  }
  return null;
}

export function describeSchedule(s: Schedule): string {
  const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  switch (s.kind) {
    case "interval":
      return s.hours === 1 ? "Every hour" : `Every ${s.hours} hours`;
    case "daily":
      return `Every day at ${hh(s.hour)} (${s.tz})`;
    case "weekly":
      return `Every ${s.weekdays.map((d) => days[d]).join(", ")} at ${hh(s.hour)} (${s.tz})`;
    case "cron":
      return `Cron "${s.expr}" (${s.tz})`;
  }
}
