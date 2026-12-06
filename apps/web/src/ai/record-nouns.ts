/**
 * What to call the records of a table in a button: “Create 3 tasks” for a database called Tasks,
 * “Create 3 rows” for one called Roadmap. The name is used only when it reads naturally as a
 * plural (a short run of plain words ending in -s); anything else gets the fallback, so a table
 * called “Q4 launch plan” never becomes “Create 3 q4 launch plans”.
 */

export type RecordNouns = { one: string; many: string };

const IRREGULAR: Record<string, string> = {
  people: "person",
  children: "child",
  men: "man",
  women: "woman",
  mice: "mouse",
};

/** Words that end in -s without being plural. */
const NOT_PLURAL = new Set(["news", "series", "species", "analytics", "metrics", "data", "status"]);

const lowerWord = (word: string) => (/^[A-Z0-9]{2,}$/.test(word) ? word : word.toLowerCase());

function singularWord(word: string): string | null {
  const lower = word.toLowerCase();
  const irregular = IRREGULAR[lower];
  if (irregular) return irregular;
  if (NOT_PLURAL.has(lower) || lower.length <= 3 || /(ss|us|is)$/.test(lower)) return null;
  if (/ies$/.test(lower)) return `${lower.slice(0, -3)}y`;
  if (/(ches|shes|xes|zes|sses)$/.test(lower)) return lower.slice(0, -2);
  if (/s$/.test(lower)) return lower.slice(0, -1);
  return null;
}

export function recordNouns(name: string, fallback: RecordNouns): RecordNouns {
  const clean = name.replace(/\s+/g, " ").trim();
  const words = clean.split(" ").filter(Boolean);
  if (!words.length || words.length > 3 || clean.length > 32) return fallback;
  if (/[^\p{L}\p{N}'’ -]/u.test(clean)) return fallback;
  const last = words[words.length - 1]!;
  const one = singularWord(last);
  if (!one) return fallback;
  const head = words.slice(0, -1).map(lowerWord);
  return {
    one: [...head, one].join(" "),
    many: [...head, lowerWord(last)].join(" "),
  };
}

/** “Create 3 tasks”, “Create 1 task”. */
export function createLabel(count: number, nouns: RecordNouns): string {
  return `Create ${count} ${count === 1 ? nouns.one : nouns.many}`;
}
