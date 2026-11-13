/**
 * All updates, grouped the way you read them: by day in your own time zone, and a burst of the
 * same person doing the same thing to the same page is one line with a count.
 */

export type FeedEntry = {
  id: string;
  kind: string;
  actor_id: string | null;
  page_id: string | null;
  teamspace_id: string | null;
  created_at: string;
};

export type FeedRow<T extends FeedEntry> = { entry: T; count: number };

const ymd = (date: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);

/** "Today", "Yesterday", "Previous 7 days" or "Earlier", by calendar day in `timeZone`. */
export function dayLabel(iso: string, now: Date, timeZone: string): string {
  const day = Date.parse(`${ymd(new Date(iso), timeZone)}T00:00:00Z`);
  const today = Date.parse(`${ymd(now, timeZone)}T00:00:00Z`);
  const diff = Math.round((today - day) / 86_400_000);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 7) return "Previous 7 days";
  return "Earlier";
}

export function groupUpdates<T extends FeedEntry>(
  entries: readonly T[],
  now: Date,
  timeZone: string,
): [string, FeedRow<T>[]][] {
  const groups: [string, FeedRow<T>[]][] = [];
  for (const entry of entries) {
    const label = dayLabel(entry.created_at, now, timeZone);
    let group = groups[groups.length - 1];
    if (!group || group[0] !== label) {
      group = [label, []];
      groups.push(group);
    }
    const previous = group[1][group[1].length - 1];
    if (
      previous &&
      previous.entry.kind === entry.kind &&
      previous.entry.actor_id === entry.actor_id &&
      previous.entry.page_id === entry.page_id &&
      previous.entry.teamspace_id === entry.teamspace_id
    )
      previous.count += 1;
    else group[1].push({ entry, count: 1 });
  }
  return groups;
}
