import {
  addMonths,
  dateOfDay,
  isWeekend,
  startOfMonth,
  startOfQuarter,
  startOfWeek,
  startOfYear,
  weekday,
} from "./dates";

export type ZoomKey = "day" | "week" | "biweek" | "month" | "quarter" | "year";

export const ZOOM_ORDER: ZoomKey[] = ["day", "week", "biweek", "month", "quarter", "year"];

export type Tier = "day" | "week" | "month" | "quarter" | "year";

export type ZoomSpec = {
  label: string;
  dayWidth: number;
  snapDays: number;
  top: Tier;
  bottom: Tier;
  weekends: boolean;
  exactTime: boolean;
};

export const ZOOMS: Record<ZoomKey, ZoomSpec> = {
  day: {
    label: "Day",
    dayWidth: 120,
    snapDays: 1,
    top: "month",
    bottom: "day",
    weekends: true,
    exactTime: true,
  },
  week: {
    label: "Week",
    dayWidth: 44,
    snapDays: 1,
    top: "month",
    bottom: "day",
    weekends: true,
    exactTime: false,
  },
  biweek: {
    label: "Bi-week",
    dayWidth: 26,
    snapDays: 1,
    top: "month",
    bottom: "day",
    weekends: true,
    exactTime: false,
  },
  month: {
    label: "Month",
    dayWidth: 12,
    snapDays: 1,
    top: "month",
    bottom: "week",
    weekends: true,
    exactTime: false,
  },
  quarter: {
    label: "Quarter",
    dayWidth: 4.5,
    snapDays: 1,
    top: "quarter",
    bottom: "month",
    weekends: false,
    exactTime: false,
  },
  year: {
    label: "Year",
    dayWidth: 2,
    snapDays: 7,
    top: "year",
    bottom: "month",
    weekends: false,
    exactTime: false,
  },
};

export function normalizeZoom(value: unknown): ZoomKey {
  if (value === "hours") return "day";
  return ZOOM_ORDER.includes(value as ZoomKey) ? (value as ZoomKey) : "week";
}

const MAX_HALF_DAYS = 18262;
const MAX_HALF_PX = 1_500_000;

export function timelineRange(zoom: ZoomKey, today: number): { start: number; end: number } {
  const half = Math.min(MAX_HALF_DAYS, Math.floor(MAX_HALF_PX / ZOOMS[zoom].dayWidth));
  return { start: today - half, end: today + half };
}

export type Cell = { start: number; end: number; key: string };

export function tierStart(tier: Tier, day: number, weekStart: 0 | 1): number {
  switch (tier) {
    case "day":
      return day;
    case "week":
      return startOfWeek(day, weekStart);
    case "month":
      return startOfMonth(day);
    case "quarter":
      return startOfQuarter(day);
    case "year":
      return startOfYear(day);
  }
}

export function tierNext(tier: Tier, start: number): number {
  switch (tier) {
    case "day":
      return start + 1;
    case "week":
      return start + 7;
    case "month":
      return addMonths(start, 1);
    case "quarter":
      return addMonths(start, 3);
    case "year":
      return addMonths(start, 12);
  }
}

export function tierCells(tier: Tier, from: number, to: number, weekStart: 0 | 1): Cell[] {
  const out: Cell[] = [];
  let start = tierStart(tier, from, weekStart);
  let guard = 0;
  while (start < to && guard++ < 5000) {
    const end = tierNext(tier, start);
    out.push({ start, end, key: `${tier}:${start}` });
    start = end;
  }
  return out;
}

export function weekendDays(from: number, to: number): number[] {
  const out: number[] = [];
  for (let day = Math.floor(from); day < to; day++) if (isWeekend(day)) out.push(day);
  return out;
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
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function cellLabel(tier: Tier, start: number, zoom: ZoomKey): string {
  const p = dateOfDay(start);
  switch (tier) {
    case "day":
      return zoom === "day" ? `${WEEKDAYS[weekday(start)]} ${p.d}` : String(p.d);
    case "week":
      return String(p.d);
    case "month":
      return zoom === "quarter" || zoom === "year"
        ? MONTHS[p.m]!.slice(0, 3)
        : `${MONTHS[p.m]} ${p.y}`;
    case "quarter":
      return `Q${Math.floor(p.m / 3) + 1} ${p.y}`;
    case "year":
      return String(p.y);
  }
}

export function shortDate(day: number): string {
  const p = dateOfDay(day);
  return `${MONTHS[p.m]!.slice(0, 3)} ${p.d}`;
}

export function snapDays(px: number, zoom: ZoomKey): number {
  const spec = ZOOMS[zoom];
  const days = px / spec.dayWidth;
  const snapped = Math.round(days / spec.snapDays) * spec.snapDays;
  return snapped === 0 ? 0 : snapped;
}

export type DayWindow = { from: number; to: number };

export function nextWindow(current: DayWindow | null, visible: DayWindow): DayWindow {
  const span = Math.max(14, visible.to - visible.from);
  const margin = Math.ceil(span / 2);
  if (
    current &&
    current.from <= visible.from - margin &&
    current.to >= visible.to + margin &&
    current.to - current.from <= span * 8
  )
    return current;
  const pad = Math.ceil(span * 1.5);
  return {
    from: startOfMonth(Math.floor(visible.from - pad)),
    to: addMonths(Math.ceil(visible.to + pad), 1),
  };
}
