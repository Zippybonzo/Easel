export const DAY_MS = 86400000;
export const HOUR_HEIGHT = 48;
export const SNAP_MINUTES = 15;
const DEFAULT_CHECKED = 5;
export const MAX_SELECTED_SOURCES = 20;

export type CalendarEventDTO = {
  id: string;
  databaseId: string;
  propertyId: string;
  title: string;
  icon: unknown;
  start: string;
  end: string;
  allDay: boolean;
  canEdit: boolean;
  lastModified: string;
  value: unknown;
};

export const COLORS = [
  "blue",
  "green",
  "orange",
  "purple",
  "pink",
  "red",
  "yellow",
  "brown",
  "gray",
] as const;
export type CalendarColor = (typeof COLORS)[number];

export function colorFor(id: string): CalendarColor {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return COLORS[hash % COLORS.length]!;
}

export const sourceKey = (databaseId: string, propertyId: string) => `${databaseId}:${propertyId}`;

const pad = (n: number) => String(n).padStart(2, "0");

export const localKey = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const keyMs = (key: string): number => Date.parse(`${key}T00:00:00.000Z`);
export const dayIndex = (key: string): number => Math.round(keyMs(key) / DAY_MS);
export const addDays = (key: string, n: number): string =>
  new Date(keyMs(key) + n * DAY_MS).toISOString().slice(0, 10);
export const weekday = (key: string): number => new Date(keyMs(key)).getUTCDay();
export const monthStart = (key: string): string => `${key.slice(0, 8)}01`;
export const addMonths = (key: string, n: number): string => {
  const d = new Date(keyMs(monthStart(key)));
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};
export const weekStart = (key: string, startWeekOn: number): string =>
  addDays(key, -((weekday(key) - startWeekOn + 7) % 7));

export type Grid = { start: string; count: number };

export const gridFor = (mode: "month" | "week", cursor: string, startWeekOn: number): Grid =>
  mode === "month"
    ? { start: weekStart(monthStart(cursor), startWeekOn), count: 42 }
    : { start: weekStart(cursor, startWeekOn), count: 7 };

export const fetchWindow = (grid: Grid): { from: string; to: string } => ({
  from: new Date(keyMs(addDays(grid.start, -1))).toISOString(),
  to: new Date(keyMs(addDays(grid.start, grid.count + 1))).toISOString(),
});

export type Placed = { event: CalendarEventDTO; startKey: string; endKey: string };

export function place(event: CalendarEventDTO): Placed {
  if (event.allDay) return { event, startKey: event.start, endKey: event.end };
  const start = new Date(event.start);
  const end = new Date(event.end);
  let endKey = localKey(end);
  if (
    end.getTime() > start.getTime() &&
    end.getHours() === 0 &&
    end.getMinutes() === 0 &&
    end.getSeconds() === 0
  )
    endKey = addDays(endKey, -1);
  const startKey = localKey(start);
  return { event, startKey, endKey: endKey < startKey ? startKey : endKey };
}

export type Bar = {
  event: CalendarEventDTO;
  colStart: number;
  colSpan: number;
  lane: number;
  continuesBefore: boolean;
  continuesAfter: boolean;
};

export function layoutBars(days: string[], placed: Placed[]): Bar[] {
  const first = days[0]!;
  const last = days[days.length - 1]!;
  const items = placed
    .filter((p) => p.endKey >= first && p.startKey <= last)
    .map((p) => {
      const from = p.startKey < first ? first : p.startKey;
      const to = p.endKey > last ? last : p.endKey;
      const colStart = dayIndex(from) - dayIndex(first);
      return {
        event: p.event,
        colStart,
        colSpan: dayIndex(to) - dayIndex(from) + 1,
        continuesBefore: p.startKey < first,
        continuesAfter: p.endKey > last,
      };
    })
    .sort(
      (a, b) =>
        a.colStart - b.colStart ||
        b.colSpan - a.colSpan ||
        a.event.start.localeCompare(b.event.start) ||
        a.event.id.localeCompare(b.event.id),
    );
  const lanes: number[] = [];
  return items.map((item) => {
    let lane = lanes.findIndex((end) => end <= item.colStart);
    if (lane === -1) lane = lanes.length;
    lanes[lane] = item.colStart + item.colSpan;
    return { ...item, lane };
  });
}

export type TimedBlock = {
  event: CalendarEventDTO;
  top: number;
  height: number;
  column: number;
  columns: number;
};

const MIN_BLOCK_MINUTES = 30;

export function layoutDay(day: string, events: CalendarEventDTO[]): TimedBlock[] {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const dayStart = new Date(y, m - 1, d).getTime();
  const dayEnd = new Date(y, m - 1, d + 1).getTime();
  const items = events
    .map((event) => {
      const start = Math.max(new Date(event.start).getTime(), dayStart);
      const end = Math.min(new Date(event.end).getTime(), dayEnd);
      const s = (start - dayStart) / 60000;
      const e = Math.max((end - dayStart) / 60000, s + MIN_BLOCK_MINUTES);
      return { event, s, e: Math.min(e, 1440) };
    })
    .filter((i) => new Date(i.event.start).getTime() < dayEnd && i.s < 1440)
    .sort((a, b) => a.s - b.s || b.e - a.e);
  const out: TimedBlock[] = [];
  let cluster: { event: CalendarEventDTO; s: number; e: number; column: number }[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const columns = Math.max(1, ...cluster.map((c) => c.column + 1));
    for (const c of cluster)
      out.push({
        event: c.event,
        top: (c.s / 60) * HOUR_HEIGHT,
        height: ((c.e - c.s) / 60) * HOUR_HEIGHT,
        column: c.column,
        columns,
      });
    cluster = [];
  };
  const columnEnds: number[] = [];
  for (const item of items) {
    if (cluster.length && item.s >= clusterEnd) {
      flush();
      columnEnds.length = 0;
    }
    let column = columnEnds.findIndex((end) => end <= item.s);
    if (column === -1) column = columnEnds.length;
    columnEnds[column] = item.e;
    cluster.push({ ...item, column });
    clusterEnd = Math.max(clusterEnd, item.e);
  }
  if (cluster.length) flush();
  return out;
}

export function shiftValue(value: unknown, deltaMs: number): Record<string, unknown> | null {
  const v = value as { start?: string; end?: string | null } | null;
  if (!v || typeof v !== "object" || !v.start) return null;
  const shift = (iso: string) => new Date(new Date(iso).getTime() + deltaMs).toISOString();
  return { ...v, start: shift(v.start), ...(v.end ? { end: shift(v.end) } : {}) };
}

export function applyMove(event: CalendarEventDTO, deltaDays: number, deltaMinutes = 0) {
  const deltaMs = deltaDays * DAY_MS + deltaMinutes * 60000;
  const value = shiftValue(event.value, deltaMs);
  if (!value) return null;
  const moved: CalendarEventDTO = event.allDay
    ? {
        ...event,
        start: addDays(event.start, deltaDays),
        end: addDays(event.end, deltaDays),
        value,
      }
    : {
        ...event,
        start: new Date(new Date(event.start).getTime() + deltaMs).toISOString(),
        end: new Date(new Date(event.end).getTime() + deltaMs).toISOString(),
        value,
      };
  return { moved, value };
}

export function snapMinutes(pixels: number): number {
  return Math.round(((pixels / HOUR_HEIGHT) * 60) / SNAP_MINUTES) * SNAP_MINUTES;
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function formatRangeTitle(mode: "month" | "week", grid: Grid, cursor: string): string {
  const d = (key: string, options: Intl.DateTimeFormatOptions) =>
    new Date(keyMs(key)).toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });
  if (mode === "month") return d(cursor, { month: "long", year: "numeric" });
  const last = addDays(grid.start, 6);
  const sameMonth = grid.start.slice(0, 7) === last.slice(0, 7);
  return sameMonth
    ? `${d(grid.start, { day: "numeric" })} – ${d(last, { day: "numeric", month: "long", year: "numeric" })}`
    : `${d(grid.start, { day: "numeric", month: "short" })} – ${d(last, { day: "numeric", month: "short", year: "numeric" })}`;
}

/**
 * The ticked calendars: the saved choice, or the first few. An opt-in one (Mail) is only ticked
 * when the member ticked it themselves.
 */
export function checkedSources(
  databases: { id: string; optIn?: boolean }[],
  saved: string[] | null,
  optedIn: string[],
): string[] {
  const usual = databases.filter((d) => !d.optIn).map((d) => d.id);
  const base = saved ?? usual.slice(0, DEFAULT_CHECKED);
  const known = new Set(usual);
  const extra = databases.filter((d) => d.optIn && optedIn.includes(d.id)).map((d) => d.id);
  return [...base.filter((id) => known.has(id)), ...extra].slice(0, MAX_SELECTED_SOURCES);
}
