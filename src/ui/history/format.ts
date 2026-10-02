export type VersionReasonLabel =
  | "interval"
  | "manual"
  | "restore"
  | "pre_restore"
  | "import"
  | "current";

const REASONS: Record<VersionReasonLabel, string | null> = {
  interval: null,
  manual: "Saved manually",
  restore: "Restored an earlier version",
  pre_restore: "Before a restore",
  import: "Imported",
  current: "Current version",
};

export const reasonLabel = (reason: string): string | null =>
  REASONS[reason as VersionReasonLabel] ?? null;

const localDayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function dayLabel(iso: string, now = new Date(), locale?: string): string {
  const date = new Date(iso);
  const key = localDayKey(date);
  if (key === localDayKey(now)) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (key === localDayKey(yesterday)) return "Yesterday";
  return date.toLocaleDateString(locale, {
    weekday: "long",
    month: "long",
    day: "numeric",
    ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}

export const timeLabel = (iso: string, locale?: string): string =>
  new Date(iso).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });

export const versionHeading = (iso: string, now = new Date(), locale?: string): string =>
  `${dayLabel(iso, now, locale)} at ${timeLabel(iso, locale)}`;

/** The heading for use mid-sentence: "today at 3:42 PM", "Monday, 28 September at 9:05 AM". */
export function versionPhrase(iso: string, now = new Date(), locale?: string): string {
  const day = dayLabel(iso, now, locale);
  const lead = day === "Today" || day === "Yesterday" ? day.toLowerCase() : day;
  return `${lead} at ${timeLabel(iso, locale)}`;
}

export function groupByDay<T extends { createdAt: string }>(
  items: T[],
  now = new Date(),
  locale?: string,
): { key: string; label: string; items: T[] }[] {
  const groups: { key: string; label: string; items: T[] }[] = [];
  for (const item of items) {
    const key = localDayKey(new Date(item.createdAt));
    const last = groups[groups.length - 1];
    if (last?.key === key) last.items.push(item);
    else groups.push({ key, label: dayLabel(item.createdAt, now, locale), items: [item] });
  }
  return groups;
}
