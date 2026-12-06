/**
 * "Changed since you looked": someone else edited a page after your last visit. Home flags these
 * on Recently visited cards and lists them first under Edited by teammates.
 */

export type VisitedPage = {
  visited_at: string | null;
  last_edited_at: string | null;
  last_edited_by: string | null;
};

export function changedSinceVisit(page: VisitedPage, viewerId: string): boolean {
  return (
    !!page.visited_at &&
    !!page.last_edited_at &&
    !!page.last_edited_by &&
    page.last_edited_by !== viewerId &&
    page.last_edited_at > page.visited_at
  );
}

/** `changed` first (flagged), then the rest of `latest` without repeats, up to `limit`. */
export function leadWithChanged<T extends { id: string }>(
  changed: readonly T[],
  latest: readonly T[],
  limit: number,
): (T & { changed_since_visit: boolean })[] {
  const seen = new Set(changed.map((row) => row.id));
  return [
    ...changed.map((row) => ({ ...row, changed_since_visit: true })),
    ...latest
      .filter((row) => !seen.has(row.id))
      .map((row) => ({ ...row, changed_since_visit: false })),
  ].slice(0, limit);
}

/** The short name on a card: the first word of a display name ("Sam" for "Sam Rivera"). */
export const shortName = (name: string | null | undefined) =>
  (name ?? "").trim().split(/\s+/)[0] || "Someone";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A compact "2h ago" for tight spaces: just now, 5m, 2h, 3d, 2w, 4mo, 1y. */
export function shortAgo(iso: string, now = Date.now()): string {
  const diff = Math.max(0, now - new Date(iso).getTime());
  if (diff < MINUTE) return "just now";
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}m ago`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h ago`;
  if (diff < 7 * DAY) return `${Math.floor(diff / DAY)}d ago`;
  if (diff < 30 * DAY) return `${Math.floor(diff / (7 * DAY))}w ago`;
  if (diff < 365 * DAY) return `${Math.floor(diff / (30 * DAY))}mo ago`;
  return `${Math.floor(diff / (365 * DAY))}y ago`;
}

/** `shortAgo` without the word "ago", for a card with no room to spare: "now", "5m", "2h", "3d". */
export const shortAgoBare = (iso: string, now = Date.now()) =>
  shortAgo(iso, now) === "just now" ? "now" : shortAgo(iso, now).replace(/ ago$/, "");
