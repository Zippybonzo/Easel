export const nowIso = (): string => new Date().toISOString();
export const iso = (d: Date | number | string): string => new Date(d).toISOString();
export const plusMs = (ms: number): string => new Date(Date.now() + ms).toISOString();
export const DAY = 86_400_000;
export const HOUR = 3_600_000;
export const MINUTE = 60_000;

export function relativeTime(input: string | Date, now = new Date()): string {
  const d = typeof input === "string" ? new Date(input) : input;
  const diff = now.getTime() - d.getTime();
  const abs = Math.abs(diff);
  const past = diff >= 0;
  const fmt = (n: number, unit: string) =>
    past ? `${n} ${unit}${n === 1 ? "" : "s"} ago` : `in ${n} ${unit}${n === 1 ? "" : "s"}`;
  if (abs < 45_000) return past ? "just now" : "in a moment";
  if (abs < HOUR) return fmt(Math.round(abs / MINUTE), "minute");
  if (abs < DAY) return fmt(Math.round(abs / HOUR), "hour");
  if (abs < 7 * DAY) return fmt(Math.round(abs / DAY), "day");
  if (abs < 30 * DAY) return fmt(Math.round(abs / (7 * DAY)), "week");
  if (abs < 365 * DAY) return fmt(Math.round(abs / (30 * DAY)), "month");
  return fmt(Math.round(abs / (365 * DAY)), "year");
}

export function dayKey(input: string | Date): string {
  const d = typeof input === "string" ? new Date(input) : input;
  return d.toISOString().slice(0, 10);
}
