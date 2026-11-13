/**
 * Typo-tolerant title matching, for when full-text search (which only matches the starts of
 * words) finds little: "meetnig notes" still finds "Meeting notes", "roadmap" finds "Road map".
 *
 * Deterministic and cheap. Every word you typed has to match a word of the title (or two title
 * words run together), either the whole word or its start, since you may still be typing it,
 * within a few edits: none for words of one to three letters or with digits in them, one for
 * four or five letters, two for longer words. A swap of two neighbouring letters is one edit.
 * Fewer edits rank first; ties keep the order the titles came in (most recently edited first).
 *
 * Pure: no imports, so the server and tests share it.
 */

/** Case and accents don't matter: "cafe" matches "Café". */
export const fold = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();

export const wordsOf = (text: string): string[] =>
  fold(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** How many edits a typed word may be from the title's word. */
export function allowedEdits(term: string): number {
  if (/\p{N}/u.test(term)) return 0;
  const length = [...term].length;
  if (length <= 3) return 0;
  if (length <= 5) return 1;
  return 2;
}

/** Whether any typed word is long enough to forgive a typo in; if not, there's nothing to add. */
export const forgivesTypos = (query: string): boolean =>
  wordsOf(query).some((term) => allowedEdits(term) > 0);

/**
 * Optimal string alignment distance (insertions, deletions, substitutions and swaps of two
 * neighbouring letters), giving up once it is sure to exceed `max` (then returns `max + 1`).
 */
export function editDistance(a: string, b: string, max: number): number {
  const s = [...a];
  const t = [...b];
  if (Math.abs(s.length - t.length) > max) return max + 1;
  if (!s.length || !t.length) return Math.max(s.length, t.length);
  let prevPrev: number[] = [];
  let prev = Array.from({ length: t.length + 1 }, (_, j) => j);
  for (let i = 1; i <= s.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      let value = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1])
        value = Math.min(value, prevPrev[j - 2]! + 1);
      row.push(value);
      if (value < best) best = value;
    }
    if (best > max) return max + 1;
    prevPrev = prev;
    prev = row;
  }
  return Math.min(prev[t.length]!, max + 1);
}

/** Edits between a typed word and a title word (whole, or its start); null when too many. */
export function wordCost(term: string, word: string): number | null {
  if (word.startsWith(term)) return 0;
  const max = allowedEdits(term);
  if (!max) return null;
  // Every letter of the typed word that the title word doesn't have at all costs an edit
  // (a swap can't make one), so most unrelated words are ruled out without the slow part.
  let absent = 0;
  for (const letter of term) if (!word.includes(letter) && ++absent > max) return null;
  let best = editDistance(term, word, max);
  const length = [...term].length;
  const letters = [...word];
  // The word may be half typed: compare with the title word's start, a letter either way.
  for (let cut = length - 1; cut <= length + 1 && best > 0; cut++) {
    if (cut < 1 || cut >= letters.length) continue;
    best = Math.min(best, editDistance(term, letters.slice(0, cut).join(""), max));
  }
  return best <= max ? best : null;
}

/** Total edits for the query to match the title, or null when some word doesn't match. */
export function typoScore(title: string, query: string): number | null {
  const terms = [...new Set(wordsOf(query))];
  if (!terms.length || terms.join("").length < 3) return null;
  const words = wordsOf(title);
  if (!words.length) return null;
  // "roadmap" for "Road map": two title words run together count as one.
  const candidates = [...words, ...words.slice(1).map((word, i) => words[i] + word)];
  let total = 0;
  for (const term of terms) {
    let best: number | null = null;
    for (const word of candidates) {
      const cost = wordCost(term, word);
      if (cost !== null && (best === null || cost < best)) best = cost;
      if (best === 0) break;
    }
    if (best === null) return null;
    total += best;
  }
  return total;
}

/** The titles that match despite typos, fewest edits first, then in the order given. */
export function rankByTypos<T extends { title: string | null }>(
  items: readonly T[],
  query: string,
  limit: number,
): T[] {
  const ranked: { item: T; score: number; order: number }[] = [];
  items.forEach((item, order) => {
    const score = typoScore(item.title ?? "", query);
    if (score !== null) ranked.push({ item, score, order });
  });
  return ranked
    .sort((a, b) => a.score - b.score || a.order - b.order)
    .slice(0, limit)
    .map((entry) => entry.item);
}
