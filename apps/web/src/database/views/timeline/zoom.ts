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
  /** Where the faint gridlines fall; the top tier's boundaries draw the stronger ones. */
  minor: Tier;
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
    minor: "day",
    weekends: true,
    exactTime: true,
  },
  week: {
    label: "Week",
    dayWidth: 44,
    snapDays: 1,
    top: "month",
    bottom: "day",
    minor: "day",
    weekends: true,
    exactTime: false,
  },
  biweek: {
    label: "Bi-week",
    dayWidth: 26,
    snapDays: 1,
    top: "month",
    bottom: "day",
    minor: "week",
    weekends: true,
    exactTime: false,
  },
  month: {
    label: "Month",
    dayWidth: 12,
    snapDays: 1,
    top: "month",
    bottom: "week",
    minor: "week",
    weekends: false,
    exactTime: false,
  },
  quarter: {
    label: "Quarter",
    dayWidth: 4.5,
    snapDays: 1,
    top: "quarter",
    bottom: "month",
    minor: "month",
    weekends: false,
    exactTime: false,
  },
  year: {
    label: "Year",
    dayWidth: 2,
    snapDays: 7,
    top: "year",
    bottom: "month",
    minor: "month",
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

/**
 * The header's top row at the start of a cell, as Notion writes it: a month by name with its
 * year only in January ("November", "December", "January 2027"), a quarter with its year only
 * in Q1, or a year.
 */
export function topLabel(tier: Tier, start: number): string {
  const p = dateOfDay(start);
  switch (tier) {
    case "month":
      return p.m === 0 ? `${MONTHS[0]} ${p.y}` : MONTHS[p.m]!;
    case "quarter": {
      const q = Math.floor(p.m / 3) + 1;
      return q === 1 ? `Q1 ${p.y}` : `Q${q}`;
    }
    case "year":
      return String(p.y);
    default:
      return shortDate(start);
  }
}

/** The label pinned to the header's left edge: the top-tier period there, always with a year. */
export function pinnedLabel(tier: Tier, day: number): string {
  const p = dateOfDay(Math.floor(day));
  switch (tier) {
    case "month":
      return `${MONTHS[p.m]} ${p.y}`;
    case "quarter":
      return `Q${Math.floor(p.m / 3) + 1} ${p.y}`;
    default:
      return String(p.y);
  }
}

export type Tick = { key: string; day: number; x: number; label: string; center: boolean };

/**
 * The header's second row: one small label per bottom-tier cell. Days and weeks are centred on
 * their first day's column (so a week tick sits over the line it starts); months, which are wide
 * enough to read as spans, start at their left edge.
 */
export function ticks(
  zoom: ZoomKey,
  from: number,
  to: number,
  weekStart: 0 | 1,
  rangeStart: number,
): Tick[] {
  const spec = ZOOMS[zoom];
  const center = spec.bottom === "day" || spec.bottom === "week";
  return tierCells(spec.bottom, from, to, weekStart).map((cell) => ({
    key: cell.key,
    day: cell.start,
    x: (cell.start + (center ? 0.5 : 0) - rangeStart) * spec.dayWidth,
    label: cellLabel(spec.bottom, cell.start, zoom),
    center,
  }));
}

/**
 * Where the today marker sits. Zooms that show times of day put it at this moment; the others
 * put it in the middle of today's column, under the day's number.
 */
export function todayX(zoom: ZoomKey, now: number, today: number, rangeStart: number): number {
  const spec = ZOOMS[zoom];
  return ((spec.exactTime ? now : today + 0.5) - rangeStart) * spec.dayWidth;
}

/** Whether a tick label would collide with the today badge (so the badge replaces it). */
export function tickHiddenByToday(tickX: number, markerX: number, gap = 22): boolean {
  return Math.abs(tickX - markerX) < gap;
}

export type GridLine = { key: string; x: number; strong: boolean };

/**
 * The body's vertical lines: a stronger one where each top-tier period starts (months, or
 * quarters and years when zoomed out) and a fainter one at each minor step between them.
 */
export function gridLines(
  zoom: ZoomKey,
  from: number,
  to: number,
  weekStart: 0 | 1,
  rangeStart: number,
): GridLine[] {
  const spec = ZOOMS[zoom];
  const strong = new Set(tierCells(spec.top, from, to, weekStart).map((c) => c.start));
  const out: GridLine[] = [];
  for (const day of strong)
    if (day >= from)
      out.push({ key: `s${day}`, x: (day - rangeStart) * spec.dayWidth, strong: true });
  for (const cell of tierCells(spec.minor, from, to, weekStart))
    if (cell.start >= from && !strong.has(cell.start))
      out.push({
        key: `m${cell.start}`,
        x: (cell.start - rangeStart) * spec.dayWidth,
        strong: false,
      });
  return out.sort((a, b) => a.x - b.x);
}

/** The day under a point `x` pixels into the lane. */
export function dayAtX(x: number, rangeStart: number, zoom: ZoomKey): number {
  return Math.floor(rangeStart + x / ZOOMS[zoom].dayWidth);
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
