/** How a chart groups a date field: one point per day, week (from Monday), month and so on. */
export type DateBucket = "day" | "week" | "month" | "quarter" | "year";

export const DATE_BUCKETS: { value: DateBucket; label: string; per: string }[] = [
  { value: "day", label: "Day", per: "per day" },
  { value: "week", label: "Week", per: "per week" },
  { value: "month", label: "Month", per: "per month" },
  { value: "quarter", label: "Quarter", per: "per quarter" },
  { value: "year", label: "Year", per: "per year" },
];

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/**
 * The key after `key` in a bucket's sequence. Keys are what the SQL produces: `2024-11-03` for
 * days and weeks (a week is named by its Monday), `2024-11`, `2024-Q4`, `2024`.
 */
export function nextBucket(key: string, bucket: DateBucket): string | null {
  if (bucket === "year") {
    const y = Number(key);
    return Number.isInteger(y) ? String(y + 1) : null;
  }
  if (bucket === "quarter") {
    const m = /^(\d{4})-Q([1-4])$/.exec(key);
    if (!m) return null;
    const q = Number(m[2]);
    return q === 4 ? `${Number(m[1]) + 1}-Q1` : `${m[1]}-Q${q + 1}`;
  }
  if (bucket === "month") {
    const m = /^(\d{4})-(\d{2})$/.exec(key);
    if (!m) return null;
    const month = Number(m[2]);
    return month === 12 ? `${Number(m[1]) + 1}-01` : `${m[1]}-${pad(month + 1)}`;
  }
  const d = new Date(`${key}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + (bucket === "week" ? 7 : 1));
  return iso(d);
}

export type SeriesPoint = { key: string; value: number; count: number };

/**
 * Turns the buckets that have records into a continuous series: periods with nothing in them
 * are added as zeros (so a quiet month shows as a dip, not a shortcut between its neighbours),
 * and `cumulative` replaces each value with the running total up to that period.
 */
export function completeSeries(
  points: SeriesPoint[],
  bucket: DateBucket,
  options: { fill: boolean; cumulative: boolean; max?: number },
): SeriesPoint[] {
  const sorted = [...points].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  let series = sorted;
  if (options.fill && sorted.length > 1) {
    const have = new Map(sorted.map((p) => [p.key, p]));
    const last = sorted[sorted.length - 1]!.key;
    const max = options.max ?? 1000;
    series = [];
    let key: string | null = sorted[0]!.key;
    while (key !== null && key <= last && series.length < max) {
      series.push(have.get(key) ?? { key, value: 0, count: 0 });
      key = nextBucket(key, bucket);
    }
    // A key the sequence cannot step through (never produced by the SQL) falls back as is.
    if (series.length < sorted.length) series = sorted;
  }
  if (!options.cumulative) return series;
  let total = 0;
  let count = 0;
  return series.map((p) => {
    total += p.value;
    count += p.count;
    return { key: p.key, value: total, count };
  });
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A bucket key as an axis label: "3 Nov 2024", "Nov 2024", "Q4 2024", "2024". */
export function bucketLabel(key: string, bucket: DateBucket): string {
  if (bucket === "year") return key;
  if (bucket === "quarter") {
    const m = /^(\d{4})-Q([1-4])$/.exec(key);
    return m ? `Q${m[2]} ${m[1]}` : key;
  }
  if (bucket === "month") {
    const m = /^(\d{4})-(\d{2})$/.exec(key);
    return m ? `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}` : key;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}` : key;
}
