import { activeFormat } from "@/lib/active-format";
import { calendarDaysFromToday, dateFrag, dateMatches, dateOperators, zonedYmd } from "./_util";
import type { PropertyCore } from "./registry.types";

export type DateConfig = {
  /** `default` follows the viewer's locale ("Nov 14, 2026", "14 Nov 2026"). */
  dateFormat:
    | "default"
    | "relative"
    | "month_day_year"
    | "day_month_year"
    | "year_month_day"
    | "full";
  /** `default` follows the viewer's locale (12 hour in en-US, 24 hour in en-GB). */
  timeFormat: "default" | "12" | "24";
  timezone?: string | null;
};
export type DateValue = {
  start: string;
  end?: string | null;
  hasTime?: boolean;
  reminder?: { unit: "minute" | "hour" | "day" | "week"; amount: number } | null;
} | null;

const pad = (n: number) => String(n).padStart(2, "0");

/** The viewer's time zone: their own choice in Settings, else (Automatic) the browser's. */
export function viewerTimezone(): string {
  const chosen = activeFormat()?.timeZone;
  if (chosen) return chosen;
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** The viewer's locale. Everything that uses it renders on the client only. */
export function viewerLocale(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || "en-US";
  } catch {
    return "en-US";
  }
}

/**
 * 12-hour clock or not. With no locale given it is the viewer's setting (Automatic resolves it
 * from their locale); with one, it is that locale's convention.
 */
export function localeUses12Hour(locale?: string): boolean {
  const active = locale === undefined ? activeFormat() : null;
  if (active) return active.clock === "12";
  locale ??= viewerLocale();
  try {
    const cycle = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hourCycle;
    return cycle === "h12" || cycle === "h11";
  } catch {
    return false;
  }
}

/** The order a locale writes numeric dates in, for input placeholders and parsing. */
export function localeDateOrder(locale?: string): "dmy" | "mdy" | "ymd" {
  const active = locale === undefined ? activeFormat() : null;
  if (active) return active.dateOrder;
  locale ??= viewerLocale();
  try {
    const parts = new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone: "UTC",
    }).formatToParts(Date.UTC(2026, 10, 14));
    const order = parts
      .filter((p) => p.type === "day" || p.type === "month" || p.type === "year")
      .map((p) => p.type[0])
      .join("");
    return order === "mdy" || order === "ymd" ? order : "dmy";
  } catch {
    return "dmy";
  }
}

const SUNDAY_REGIONS = new Set([
  "US",
  "CA",
  "MX",
  "BR",
  "JP",
  "KR",
  "TW",
  "HK",
  "IL",
  "PH",
  "IN",
  "ZA",
  "AU",
  "SA",
  "AR",
  "CO",
  "PE",
  "VE",
  "GT",
  "HN",
  "NI",
  "PA",
  "PR",
  "DO",
  "SV",
  "BO",
  "PY",
  "KE",
  "TH",
  "ID",
  "PK",
  "BD",
]);

/** 0 for Sunday, 1 for Monday, from the locale's week data where the browser has it. */
export function localeWeekStart(locale?: string): 0 | 1 {
  const active = locale === undefined ? activeFormat() : null;
  if (active) return active.weekStart;
  locale ??= viewerLocale();
  try {
    const intl = new Intl.Locale(locale) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
      maximize: () => Intl.Locale;
    };
    const info = intl.getWeekInfo?.() ?? intl.weekInfo;
    if (info) return info.firstDay === 1 ? 1 : 0;
    const region = intl.maximize().region ?? "";
    return SUNDAY_REGIONS.has(region) ? 0 : 1;
  } catch {
    return 1;
  }
}

/** A date input placeholder in the locale's order, such as MM/DD/YYYY. */
export function datePlaceholder(order: "dmy" | "mdy" | "ymd" = localeDateOrder()): string {
  return order === "mdy" ? "MM/DD/YYYY" : order === "ymd" ? "YYYY/MM/DD" : "DD/MM/YYYY";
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
  options: { timezone?: string | null; now?: Date; locale?: string } = {},
): string {
  if (!v?.start) return "";
  const tz = options.timezone ?? cfg.timezone ?? viewerTimezone();
  const now = options.now ?? new Date();
  const locale = options.locale ?? viewerLocale();
  // The viewer's own clock and date order apply unless a locale was asked for.
  const twelveHour =
    cfg.timeFormat === "12" || (cfg.timeFormat !== "24" && localeUses12Hour(options.locale));
  // A chosen date order is followed; Automatic keeps the locale's own way of writing dates.
  const active = options.locale === undefined ? activeFormat() : null;
  const order = active?.chosen.dateOrder ? active.dateOrder : undefined;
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
      case "day_month_year":
        base = `${pad(day)}/${pad(m)}/${y}`;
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
        base = order ? orderedDate(order, y, m, day) : localeDate(locale, y, m, day);
    }
    if (v.hasTime) {
      const hm = timeParts(d, tz);
      base += twelveHour
        ? ` ${((hm.h + 11) % 12) + 1}:${pad(hm.mi)} ${hm.h < 12 ? "AM" : "PM"}`
        : ` ${pad(hm.h)}:${pad(hm.mi)}`;
    }
    return base;
  };
  return v.end ? `${fmtOne(v.start)} → ${fmtOne(v.end)}` : fmtOne(v.start);
}

/** A date in the viewer's chosen order: "Nov 14, 2026", "14 Nov 2026" or "2026-11-14". */
function orderedDate(order: "dmy" | "mdy" | "ymd", y: number, m: number, d: number): string {
  if (order === "ymd") return `${y}-${pad(m)}-${pad(d)}`;
  const month = MONTHS[m - 1]!.slice(0, 3);
  return order === "mdy" ? `${month} ${d}, ${y}` : `${d} ${month} ${y}`;
}

function localeDate(locale: string, y: number, m: number, d: number): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }).format(Date.UTC(y, m - 1, d));
  } catch {
    return `${MONTHS[m - 1]!.slice(0, 3)} ${d}, ${y}`;
  }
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
      dateFormat: (cfg?.dateFormat ?? "default") as DateConfig["dateFormat"],
      timeFormat: (cfg?.timeFormat ?? "default") as DateConfig["timeFormat"],
    },
  );
}

export const dateProperty: PropertyCore<DateConfig, DateValue> = {
  id: "date",
  label: "Date",
  icon: "Calendar",
  group: "basic",
  defaultConfig: () => ({ dateFormat: "default", timeFormat: "default", timezone: null }),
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
