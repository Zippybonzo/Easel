/**
 * Chat search's options, shared by the search screen and the server (`searchMessages`). The
 * server checks every room against the reader's access before it searches, so these only ever
 * narrow what someone may already read.
 */

/**
 * `all`: every conversation you can read, including public channels you haven't joined (as
 * Slack's search does). `joined`: only the conversations you're in.
 */
export type ChatSearchScope = "all" | "joined";
/** `channels`: channels only. `people`: direct messages and groups only. */
export type ChatSearchKind = "channels" | "people";
/** `new`: newest first. `best`: closest match first (FTS5's bm25). */
export type ChatSearchSort = "new" | "best";

export type ChatSearchOptions = {
  scope?: ChatSearchScope;
  kind?: ChatSearchKind | null;
  roomId?: string | null;
  authorId?: string | null;
  /** Calendar days, `YYYY-MM-DD`, both inclusive, in UTC. */
  after?: string | null;
  before?: string | null;
  sort?: ChatSearchSort;
  limit?: number;
  offset?: number;
};

/** How far back paging goes: past this, narrow the search instead. */
export const CHAT_SEARCH_MAX_OFFSET = 500;
/** Rooms named in one FTS5 `room:(…)` filter. */
export const CHAT_SEARCH_ROOMS_PER_QUERY = 100;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A `YYYY-MM-DD` day as the first (or, with `end`, the last) instant of it; null if invalid. */
export function dayBound(day: string | null | undefined, end = false): string | null {
  if (!day || !DAY.test(day)) return null;
  const at = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day) return null;
  if (end) at.setUTCDate(at.getUTCDate() + 1);
  return at.toISOString();
}

/**
 * The FTS5 match for some words within some rooms of a workspace. Ids are ULIDs (checked by the
 * caller) and the words come from `ftsQuery`, so nothing here can break out of the expression.
 */
export function ftsMatch(workspaceId: string, words: string, roomIds: string[]): string {
  const rooms =
    roomIds.length === 1
      ? `room:"${roomIds[0]}"`
      : `room:(${roomIds.map((id) => `"${id}"`).join(" OR ")})`;
  return `ws:"${workspaceId}" AND ${rooms} AND body:(${words})`;
}

/** The ranges people pick from, as `after` days counted back from today (UTC). */
export const CHAT_SEARCH_WHEN = [
  { value: "any", label: "Any time", days: null },
  { value: "day", label: "Past 24 hours", days: 1 },
  { value: "week", label: "Past week", days: 7 },
  { value: "month", label: "Past month", days: 30 },
  { value: "year", label: "Past year", days: 365 },
] as const;
export type ChatSearchWhen = (typeof CHAT_SEARCH_WHEN)[number]["value"];

export function whenToAfter(when: ChatSearchWhen, now = new Date()): string | null {
  const days = CHAT_SEARCH_WHEN.find((w) => w.value === when)?.days;
  if (!days) return null;
  const at = new Date(now);
  at.setUTCDate(at.getUTCDate() - days);
  return at.toISOString().slice(0, 10);
}
