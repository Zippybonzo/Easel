/**
 * Orders people by who you most likely mean, for every place that picks a person: the editor's
 * `@` menu, the comment composer, the share dialog and teamspace "Add members".
 *
 * A word that starts with what you typed beats a match in the middle of a word ("ki" finds
 * "Kit" before "Nikita"). Within that, the people around this page come first: whoever is in
 * the thread, on the page right now, already mentioned or commenting on it, or the page is
 * shared with, and the last few people you picked. You come last. Everything else keeps the
 * order it arrived in, so the list doesn't reshuffle between keystrokes.
 */

export type RankablePerson = { id: string; name: string; username?: string | null };

export type PeopleSignals = {
  /** The viewer: always listed last. */
  me?: string | null;
  /** People in the comment thread being replied to. */
  thread?: Iterable<string>;
  /** People on the page right now. */
  present?: Iterable<string>;
  /** People already mentioned in the page or commenting on it. */
  involved?: Iterable<string>;
  /** People the page is explicitly shared with. */
  sharedWith?: Iterable<string>;
  /** Your last picks, most recent first. */
  recent?: readonly string[];
};

export type MatchQuality = "word" | "substring";

const WEIGHT = { thread: 40, present: 16, involved: 12, sharedWith: 8 } as const;
const RECENT_WEIGHTS = [10, 8, 6, 4, 2];
export const RECENT_PEOPLE_LIMIT = RECENT_WEIGHTS.length;

const fold = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const words = (text: string): string[] =>
  fold(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/**
 * How well a person matches a query: every typed word starts a word of their name or username
 * ("word"), the query appears inside either ("substring"), or not at all (null). An empty
 * query matches everyone as "word".
 */
export function matchQuality(person: RankablePerson, query: string): MatchQuality | null {
  const q = fold(query.trim().replace(/^@/, ""));
  if (!q) return "word";
  const name = fold(person.name ?? "");
  const username = fold(person.username ?? "");
  const tokens = q.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const own = [...words(person.name ?? ""), ...words(person.username ?? "")];
  if (tokens.length && tokens.every((t) => own.some((w) => w.startsWith(t)))) return "word";
  if (name.includes(q) || username.includes(q)) return "substring";
  return null;
}

type SignalSets = {
  thread: Set<string>;
  present: Set<string>;
  involved: Set<string>;
  sharedWith: Set<string>;
  recent: readonly string[];
};

const signalSets = (signals: PeopleSignals): SignalSets => ({
  thread: new Set(signals.thread ?? []),
  present: new Set(signals.present ?? []),
  involved: new Set(signals.involved ?? []),
  sharedWith: new Set(signals.sharedWith ?? []),
  recent: (signals.recent ?? []).slice(0, RECENT_WEIGHTS.length),
});

function boostOf(id: string, sets: SignalSets): number {
  let score = 0;
  if (sets.thread.has(id)) score += WEIGHT.thread;
  if (sets.present.has(id)) score += WEIGHT.present;
  if (sets.involved.has(id)) score += WEIGHT.involved;
  if (sets.sharedWith.has(id)) score += WEIGHT.sharedWith;
  const recentAt = sets.recent.indexOf(id);
  if (recentAt >= 0) score += RECENT_WEIGHTS[recentAt]!;
  return score;
}

/** Boost from the people around the page; higher means more likely the person you mean. */
export const personBoost = (id: string, signals: PeopleSignals = {}): number =>
  boostOf(id, signalSets(signals));

/**
 * The people matching `query`, best first. Pure and stable: equal people keep their input
 * order, so the same inputs always give the same list.
 */
export function rankPeople<T extends RankablePerson>(
  people: readonly T[],
  query: string,
  signals: PeopleSignals = {},
): T[] {
  const sets = signalSets(signals);
  const scored: { person: T; me: number; tier: number; boost: number; index: number }[] = [];
  people.forEach((person, index) => {
    const quality = matchQuality(person, query);
    if (!quality) return;
    scored.push({
      person,
      me: signals.me && person.id === signals.me ? 1 : 0,
      tier: quality === "word" ? 0 : 1,
      boost: boostOf(person.id, sets),
      index,
    });
  });
  scored.sort((a, b) => a.me - b.me || a.tier - b.tier || b.boost - a.boost || a.index - b.index);
  return scored.map((s) => s.person);
}

/** `recent` with `id` moved to the front, without repeats, at most `limit` long. */
export function pushRecentPerson(
  recent: readonly string[],
  id: string,
  limit = RECENT_PEOPLE_LIMIT,
): string[] {
  return [id, ...recent.filter((r) => r !== id)].slice(0, limit);
}

const recentKey = (workspaceId: string) => `easel-recent-people:${workspaceId}`;

/** The people you picked last in this workspace, most recent first (this browser only). */
export function readRecentPeople(workspaceId: string | null | undefined): string[] {
  if (!workspaceId) return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(recentKey(workspaceId)) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string").slice(0, RECENT_PEOPLE_LIMIT)
      : [];
  } catch {
    return [];
  }
}

/** Remembers a pick so the next person picker starts with them. */
export function rememberPickedPerson(workspaceId: string | null | undefined, id: string): void {
  if (!workspaceId || !id) return;
  try {
    localStorage.setItem(
      recentKey(workspaceId),
      JSON.stringify(pushRecentPerson(readRecentPeople(workspaceId), id)),
    );
  } catch {}
}
