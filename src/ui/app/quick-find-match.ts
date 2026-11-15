/**
 * Quick find answers from the pages you visited recently while the server search is on its
 * way: every word you typed has to appear in the title (case-insensitive), and a title that
 * starts with your words beats one that only has them at the start of a word, which beats one
 * that has them anywhere. Ties keep the recency order.
 */

export const LOCAL_MATCH_LIMIT = 5;

/** Case and accents don't matter: "cafe" finds "Café". */
const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();

const termsOf = (query: string) => [...new Set(fold(query.trim()).split(/\s+/).filter(Boolean))];

const isWordStart = (title: string, at: number) =>
  at === 0 || !/[\p{L}\p{N}]/u.test(title[at - 1]!);

/** 0 when the title starts with the query, 1 when every term starts a word, 2 otherwise. */
export function titleRank(title: string, query: string): number | null {
  const terms = termsOf(query);
  if (!terms.length) return null;
  const lower = fold(title);
  if (!terms.every((term) => lower.includes(term))) return null;
  if (lower.startsWith(fold(query.trim()))) return 0;
  const wordStarts = terms.every((term) => {
    let at = lower.indexOf(term);
    while (at !== -1) {
      if (isWordStart(lower, at)) return true;
      at = lower.indexOf(term, at + 1);
    }
    return false;
  });
  return wordStarts ? 1 : 2;
}

export function matchRecents<T extends { title: string | null }>(
  recents: readonly T[],
  query: string,
  limit = LOCAL_MATCH_LIMIT,
): T[] {
  const ranked: { item: T; rank: number; order: number }[] = [];
  recents.forEach((item, order) => {
    const rank = titleRank(item.title || "Untitled", query);
    if (rank !== null) ranked.push({ item, rank, order });
  });
  return ranked
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .slice(0, limit)
    .map((entry) => entry.item);
}

/**
 * Commands found by their name or any of their other words ("dark" finds "Switch to dark
 * mode", "preferences" finds "Settings"). A name match beats a keyword match; ties keep the
 * list's order.
 */
export function matchCommands<T extends { title: string; keywords?: readonly string[] }>(
  commands: readonly T[],
  query: string,
  limit = commands.length,
): T[] {
  if (!query.trim()) return commands.slice(0, limit);
  const ranked: { item: T; rank: number; order: number }[] = [];
  commands.forEach((item, order) => {
    const byTitle = titleRank(item.title, query);
    const byKeyword = titleRank([item.title, ...(item.keywords ?? [])].join(" "), query);
    const rank = byTitle ?? (byKeyword === null ? null : 3 + byKeyword);
    if (rank !== null) ranked.push({ item, rank, order });
  });
  return ranked
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .slice(0, limit)
    .map((entry) => entry.item);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A compact "when" for a result row: now, 5m, 3h, 2d, then the date ("Oct 4", "Oct 4, 2024"). */
export function shortTime(iso: string | null | undefined, now: Date): string {
  if (!iso) return "";
  const then = new Date(iso);
  const diff = now.getTime() - then.getTime();
  if (!Number.isFinite(diff)) return "";
  if (diff < 60_000) return "now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d`;
  const day = `${MONTHS[then.getMonth()]} ${then.getDate()}`;
  return then.getFullYear() === now.getFullYear() ? day : `${day}, ${then.getFullYear()}`;
}

/** Remembered searches: newest first, no repeats (ignoring case), at most `limit`. */
export function rememberSearch(list: readonly string[], text: string, limit = 5): string[] {
  const clean = text.trim().replace(/\s+/g, " ");
  if (!clean) return [...list];
  const key = fold(clean);
  return [clean, ...list.filter((item) => fold(item) !== key)].slice(0, limit);
}
