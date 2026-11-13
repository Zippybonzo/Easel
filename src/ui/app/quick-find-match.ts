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
