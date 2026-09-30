import type { PropertyDTO, RowDTO } from "../../types";

const DAY_MS = 86400000;

export const dayNumber = (iso: string) => Math.floor(new Date(iso).getTime() / DAY_MS);

type DateRangeValue = { start?: string; end?: string | null };

const readDate = (value: unknown): DateRangeValue | null => {
  if (!value) return null;
  if (typeof value === "string") return { start: value };
  return value as DateRangeValue;
};

export function eventSpan(
  row: RowDTO,
  dateProperty: PropertyDTO,
  endProperty: PropertyDTO | null,
): { start: number; end: number } | null {
  const startValue = readDate(row.values[dateProperty.id]);
  if (!startValue?.start) return null;
  const start = dayNumber(startValue.start);
  let end = startValue.end ? dayNumber(startValue.end) : start;
  if (endProperty) {
    const endValue = readDate(row.values[endProperty.id]);
    const raw = endValue?.end ?? endValue?.start;
    if (raw) end = dayNumber(raw);
  }
  return { start, end: Math.max(start, end) };
}

export function shiftedDate(
  value: unknown,
  deltaDays: number,
): { start: string; end?: string | null } & Record<string, unknown> {
  const v = (typeof value === "object" && value ? value : {}) as {
    start: string;
    end?: string | null;
  };
  const shift = (iso: string) =>
    new Date(new Date(iso).getTime() + deltaDays * DAY_MS).toISOString();
  return {
    ...v,
    start: shift(v.start),
    ...(v.end ? { end: shift(v.end) } : {}),
  };
}

export type Segment = {
  row: RowDTO;
  colStart: number;
  colSpan: number;
  lane: number;
  continuesBefore: boolean;
  continuesAfter: boolean;
  firstDay: number;
};

export function layoutWeek(
  weekDays: Date[],
  rows: RowDTO[],
  spans: Map<string, { start: number; end: number }>,
): Segment[] {
  const numbers = weekDays.map((d) => dayNumber(d.toISOString()));
  const first = numbers[0]!;
  const last = numbers[numbers.length - 1]!;
  const visible = rows
    .map((row) => ({ row, span: spans.get(row.id)! }))
    .filter(({ span }) => span && span.start <= last && span.end >= first)
    .sort(
      (a, b) =>
        a.span.start - b.span.start || b.span.end - b.span.start - (a.span.end - a.span.start),
    );
  const laneEnds: number[] = [];
  const out: Segment[] = [];
  for (const { row, span } of visible) {
    const colStart = numbers.findIndex((n) => n >= span.start);
    let colEnd = -1;
    numbers.forEach((n, i) => {
      if (n <= span.end) colEnd = i;
    });
    if (colStart < 0 || colEnd < colStart) continue;
    let lane = laneEnds.findIndex((end) => end < colStart);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = colEnd;
    out.push({
      row,
      colStart,
      colSpan: colEnd - colStart + 1,
      lane,
      continuesBefore: span.start < numbers[colStart]!,
      continuesAfter: span.end > numbers[colEnd]!,
      firstDay: numbers[colStart]!,
    });
  }
  return out;
}
