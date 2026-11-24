import type { TextIssue } from "./rules";

/**
 * Spelling, from a Hunspell dictionary (read by Typo.js) loaded on first use. The files sit in public/ and are
 * fetched once (the browser caches them), so people who never type never download them. A
 * personal word list, kept in this browser, holds words someone chose to add.
 */

type Speller = {
  correct(word: string): boolean;
  suggest(word: string): string[];
  add(word: string): unknown;
};

const PERSONAL_KEY = "easel-spellcheck-words";
const BRITISH = /^en-(GB|AU|NZ|IE|ZA|IN)/i;

let speller: Speller | null = null;
let loading: Promise<Speller | null> | null = null;
const personal = new Set<string>();
/** Words added this session; Typo.js has no way to add to a loaded dictionary. */
const added = new Set<string>();
const listeners = new Set<() => void>();

function readPersonal(): string[] {
  try {
    const raw = localStorage.getItem(PERSONAL_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((w): w is string => typeof w === "string") : [];
  } catch {
    return [];
  }
}

for (const word of typeof localStorage === "undefined" ? [] : readPersonal())
  personal.add(word.toLowerCase());

/** Loads the dictionary once. Resolves to null when it can't, so spelling just stays quiet. */
export function loadDictionary(): Promise<Speller | null> {
  if (speller) return Promise.resolve(speller);
  loading ??= (async () => {
    try {
      const lang = BRITISH.test(navigator.language) ? "en-GB" : "en-US";
      const [aff, dic, { default: Typo }] = await Promise.all([
        fetch(`/dictionaries/${lang}.aff`).then((r) => (r.ok ? r.text() : Promise.reject(r))),
        fetch(`/dictionaries/${lang}.dic`).then((r) => (r.ok ? r.text() : Promise.reject(r))),
        import("typo-js"),
      ]);
      const typo = new Typo(lang.replace("-", "_"), aff, dic);
      const made: Speller = {
        correct: (word) => typo.check(word),
        suggest: (word) => rank(word, typo.suggest(word, 15)),
        add: (word) => added.add(word.toLowerCase()),
      };
      for (const word of personal) made.add(word);
      speller = made;
      return made;
    } catch {
      loading = null;
      return null;
    }
  })();
  return loading;
}

/** Remember a word as correct, here and in every later session in this browser. */
export function addToDictionary(word: string) {
  const lower = word.toLowerCase();
  personal.add(lower);
  speller?.add(word);
  try {
    localStorage.setItem(PERSONAL_KEY, JSON.stringify([...personal]));
  } catch {
    // Private windows and full storage still get the word for this session.
  }
  for (const fn of listeners) fn();
}

export function onDictionaryChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Damerau–Levenshtein distance: a swapped pair of letters ("wrod") counts as one slip. */
function distance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

/** Typo.js orders suggestions loosely; closest spelling first reads far better. */
function rank(word: string, found: string[]): string[] {
  const lower = word.toLowerCase();
  const seen = new Set<string>();
  const scored: [number, string][] = [];
  for (const s of found) {
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    // Keep the writer's capitalisation rather than a dictionary's ("Bod" for "bod").
    if (/^[A-Z]/.test(s) && !/^[A-Z]/.test(word) && seen.has(key)) {
      if (found.some((o) => o.toLowerCase() === key && /^[a-z]/.test(o))) continue;
    }
    const score =
      distance(lower, key) * 10 +
      (key[0] === lower[0] ? 0 : 3) +
      Math.abs(key.length - lower.length);
    scored.push([score, s]);
  }
  return scored
    .sort((a, b) => a[0] - b[0])
    .slice(0, 4)
    .map(([, s]) => s);
}

const WORD_RE = /[A-Za-zÀ-ɏ][A-Za-zÀ-ɏ'’]*/g;
/** Things that look like words but belong to the machine: links, addresses, paths, handles. */
const OPAQUE = /(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+|(?:[\w.-]+\/){2,}\S*|[#@$:][\w-]+/gi;

/** Same length, with links and the like blanked, so offsets still line up. */
function mask(text: string): string {
  return text.replace(OPAQUE, (m) => " ".repeat(m.length));
}

function matchCase(original: string, suggestion: string): string {
  if (original.length > 1 && original === original.toUpperCase()) return suggestion.toUpperCase();
  if (/^[A-Z]/.test(original) && /^[a-z]/.test(suggestion))
    return suggestion[0].toUpperCase() + suggestion.slice(1);
  return suggestion;
}

/** Whether this word is worth checking at all. Names, acronyms and code-ish words aren't. */
function checkable(word: string, start: number, text: string): boolean {
  const bare = word.replace(/['’]/g, "");
  if (bare.length < 2) return false;
  // ALL CAPS (NASA, SQL) and camelCase or iPhone-style words are the writer's own.
  if (bare === bare.toUpperCase()) return false;
  if (/[a-zß-ÿ][A-Z]/.test(bare)) return false;
  // Next to digits or underscores it's a version, a size or an identifier: "v2beta", "10px".
  if (/[\d_]/.test(text[start - 1] ?? "") || /[\d_]/.test(text[start + word.length] ?? ""))
    return false;
  // A capital mid-sentence is a name. Spelling a name wrong is rarer than meeting an unknown one.
  if (/^[A-Z]/.test(bare)) {
    const before = text.slice(0, start).trimEnd();
    if (before && !/[.!?:\n]$/.test(before) && !/[“"(]$/.test(before)) return false;
  }
  return true;
}

const lookup = (spell: Speller, word: string) => {
  const plain = word.replace(/’/g, "'");
  if (personal.has(plain.toLowerCase())) return true;
  if (added.has(plain.toLowerCase()) || spell.correct(plain)) return true;
  // Possessives of known words ("Anna's", "the team's") are fine.
  const stem = plain.replace(/'s$/i, "");
  return stem !== plain && (personal.has(stem.toLowerCase()) || spell.correct(stem));
};

export type SpellIssue = TextIssue & {
  /** Suggestions cost a little to work out, so they wait until the hover card asks. */
  suggest: () => string[];
  word: string;
};

export function checkSpelling(spell: Speller, text: string): SpellIssue[] {
  const out: SpellIssue[] = [];
  const masked = mask(text);
  WORD_RE.lastIndex = 0;
  for (let m = WORD_RE.exec(masked); m; m = WORD_RE.exec(masked)) {
    const word = m[0].replace(/['’]+$/, "");
    if (!checkable(word, m.index, masked) || lookup(spell, word)) continue;
    const from = m.index;
    const to = from + word.length;
    out.push({
      kind: "spelling",
      from,
      to,
      word,
      message: "Possible spelling mistake",
      fixes: [],
      suggest: () =>
        spell
          .suggest(word.replace(/’/g, "'"))
          .slice(0, 4)
          .map((s) => matchCase(word, s)),
    });
  }
  return out;
}
