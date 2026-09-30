import { calendarDaysFromToday, dateFrag, dateMatches, dateOperators, zonedYmd } from "./_util";
import type { PropertyCore } from "./registry.types";

export type DateConfig = {
  dateFormat: "relative" | "month_day_year" | "day_month_year" | "year_month_day" | "full";
  timeFormat: "12" | "24";
  timezone?: string | null;
};
export type DateValue = {
  start: string;
  end?: string | null;
  hasTime?: boolean;
  reminder?: { unit: "minute" | "hour" | "day" | "week"; amount: number } | null;
} | null;

const pad = (n: number) => String(n).padStart(2, "0");

export function viewerTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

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

export function formatDateValue(
  v: DateValue,
  cfg: DateConfig,
  options: { timezone?: string | null; now?: Date } = {},
): string {
  if (!v?.start) return "";
  const tz = options.timezone ?? cfg.timezone ?? viewerTimezone();
  const now = options.now ?? new Date();
  const fmtOne = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const allDay = !v.hasTime;
    const p = zonedYmd(d, allDay ? "UTC" : tz);
    const y = p.y;
    const m = p.m + 1;
    const day = p.d;
    let base: string;
    switch (cfg.dateFormat) {
      case "month_day_year":
        base = `${pad(m)}/${pad(day)}/${y}`;
        break;
      case "year_month_day":
        base = `${y}/${pad(m)}/${pad(day)}`;
        break;
      case "full":
        base = `${MONTHS[m - 1]} ${day}, ${y}`;
        break;
      case "relative": {
        const diff = calendarDaysFromToday(iso, now, tz);
        if (diff === 0) base = "Today";
        else if (diff === 1) base = "Tomorrow";
        else if (diff === -1) base = "Yesterday";
        else base = `${MONTHS[m - 1]!.slice(0, 3)} ${day}, ${y}`;
        break;
      }
      default:
        base = `${pad(day)}/${pad(m)}/${y}`;
    }
    if (v.hasTime) {
      const hm = timeParts(d, tz);
      base +=
        cfg.timeFormat === "24"
          ? ` ${pad(hm.h)}:${pad(hm.mi)}`
          : ` ${((hm.h + 11) % 12) + 1}:${pad(hm.mi)} ${hm.h < 12 ? "AM" : "PM"}`;
    }
    return base;
  };
  return v.end ? `${fmtOne(v.start)} → ${fmtOne(v.end)}` : fmtOne(v.start);
}

function timeParts(d: Date, tz: string): { h: number; mi: number } {
  if (tz === "UTC") return { h: d.getUTCHours(), mi: d.getUTCMinutes() };
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      hour: "numeric",
      minute: "numeric",
    }).formatToParts(d);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    return { h: get("hour") % 24, mi: get("minute") };
  } catch {
    return { h: d.getUTCHours(), mi: d.getUTCMinutes() };
  }
}

export function formatLooseDate(
  iso: string,
  cfg: { dateFormat?: string; timeFormat?: string } | undefined,
): string {
  const hasTime = iso.includes("T") && !iso.endsWith("T00:00:00.000Z");
  return formatDateValue(
    { start: iso, hasTime },
    {
      dateFormat: (cfg?.dateFormat ?? "day_month_year") as DateConfig["dateFormat"],
      timeFormat: (cfg?.timeFormat ?? "24") as DateConfig["timeFormat"],
    },
  );
}

export const dateProperty: PropertyCore<DateConfig, DateValue> = {
  id: "date",
  label: "Date",
  icon: "Calendar",
  group: "basic",
  defaultConfig: () => ({ dateFormat: "day_month_year", timeFormat: "24", timezone: null }),
  empty: () => null,
  isEmpty: (v) => !v?.start,
  toText: (v, cfg) => formatDateValue(v, cfg),
  toDate: (v) => (v?.start ? { start: v.start, end: v.end ?? undefined } : null),
  toNumber: (v) => (v?.start ? new Date(v.start).getTime() : null),
  parse: (input) => {
    const s = input.trim();
    if (!s) return null;
    const [startRaw, endRaw] = s.split(/\s*(?:→|->|\.\.)\s*/);
    const start = new Date(startRaw!);
    if (Number.isNaN(start.getTime())) return undefined;
    const hasTime = /\d{1,2}:\d{2}/.test(startRaw!);
    const value: DateValue = { start: start.toISOString(), hasTime };
    if (endRaw) {
      const end = new Date(endRaw);
      if (!Number.isNaN(end.getTime())) value!.end = end.toISOString();
    }
    return value;
  },
  validate: (v) => {
    if (v === null || v === undefined || v === "") return { ok: true, value: null };
    if (typeof v === "string") {
      const d = new Date(v);
      return Number.isNaN(d.getTime())
        ? { ok: false, error: "Invalid date" }
        : { ok: true, value: { start: d.toISOString(), hasTime: v.includes("T") } };
    }
    const o = v as any;
    if (!o || typeof o !== "object" || typeof o.start !== "string")
      return { ok: false, error: "Date needs a start" };
    if (Number.isNaN(new Date(o.start).getTime()))
      return { ok: false, error: "Invalid start date" };
    if (o.end && Number.isNaN(new Date(o.end).getTime()))
      return { ok: false, error: "Invalid end date" };
    if (o.end && new Date(o.end).getTime() < new Date(o.start).getTime())
      return { ok: false, error: "End is before start" };
    return { ok: true, value: o as DateValue };
  },
  serialise: (v, cfg) => ({
    json: v,
    text: formatDateValue(v, cfg),
    number: v?.start ? new Date(v.start).getTime() : null,
    date: v?.start ?? null,
    dateEnd: v?.end ?? null,
  }),
  filterOperators: dateOperators,
  compile: (ctx) => dateFrag(ctx),
  matches: (v, ctx) => dateMatches(v?.start ?? null, ctx),
  sortKey: (v) => (v?.start ? new Date(v.start).getTime() : null),
  aggregations: [
    "none",
    "count_all",
    "count_values",
    "count_unique_values",
    "count_empty",
    "count_not_empty",
    "percent_empty",
    "percent_not_empty",
    "earliest_date",
    "latest_date",
    "date_range",
  ],
  groupKeys: (v) => {
    if (!v?.start) return [{ key: "", label: "No Date" }];
    return [{ key: v.start.slice(0, 10), label: v.start.slice(0, 10) }];
  },
  formSupported: true,
};
