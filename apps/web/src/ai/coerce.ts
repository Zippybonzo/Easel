/**
 * Reading what a model wrote as a value of the right type. Models answer in whatever form they
 * like ("1,200", "March 3, 2026", "yes"); these take the forms that cannot be misread and
 * return nothing for the rest, so a guess never reaches a property or a filter.
 */

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

const monthOf = (word: string): number => {
  const w = word.toLowerCase();
  return w.length < 3 ? -1 : MONTHS.findIndex((m) => m.startsWith(w) || w.startsWith(m));
};

/**
 * A date a model wrote in a form we can read without guessing, as YYYY-MM-DD; null otherwise.
 * ISO dates with a time or slashes, "March 3, 2026" and "3 March 2026" are understood.
 * "03/04/2026" is not: it is March or April depending on who wrote it, so it is dropped.
 */
export function normaliseAiDate(raw: string): string | null {
  const text = raw.trim();
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(text);
  const monthFirst =
    /^(?:[a-z]+,?\s+)?([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(text);
  const dayFirst =
    /^(?:[a-z]+,?\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\.?,?\s+(\d{4})$/i.exec(text);
  let parts: [number, number, number] | null = null;
  if (iso) parts = [Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])];
  else if (monthFirst)
    parts = [Number(monthFirst[3]), monthOf(monthFirst[1]!), Number(monthFirst[2])];
  else if (dayFirst) parts = [Number(dayFirst[3]), monthOf(dayFirst[2]!), Number(dayFirst[1])];
  if (!parts) return null;
  const [y, m, d] = parts;
  if (m < 0 || m > 11 || d < 1) return null;
  const check = new Date(Date.UTC(y, m, d));
  // Date.UTC rolls 30 February over into March: a day that is not on the calendar stays dropped.
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m || check.getUTCDate() !== d)
    return null;
  return `${String(y).padStart(4, "0")}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** A number the model wrote as text ("1,200", "$40", "3.5") as a number; undefined if unsure. */
export function parseAiNumber(raw: unknown): number | undefined {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : undefined;
  if (typeof raw !== "string") return undefined;
  let text = raw.replace(/[\s $€£¥]/g, "");
  if (!/^-?[\d.,]+$/.test(text) || !/\d/.test(text)) return undefined;
  const dot = text.lastIndexOf(".");
  const comma = text.lastIndexOf(",");
  if (dot !== -1 && comma !== -1) {
    // Both appear: the one that comes last is the decimal point ("1,200.50" or "1.200,50").
    const decimal = dot > comma ? "." : ",";
    const group = decimal === "." ? /,/g : /\./g;
    text = text.replace(group, "").replace(decimal, ".");
  } else if (comma !== -1) {
    if (/^-?\d{1,3}(,\d{3})+$/.test(text)) text = text.replace(/,/g, "");
    else if (/^-?\d+,\d{1,2}$/.test(text)) text = text.replace(",", ".");
    else return undefined;
  } else if ((text.match(/\./g) ?? []).length > 1) {
    if (!/^-?\d{1,3}(\.\d{3})+$/.test(text)) return undefined;
    text = text.replace(/\./g, "");
  }
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}

/** A yes or no a model wrote as a boolean or a word; undefined if it is neither. */
export function parseAiBool(raw: unknown): boolean | undefined {
  if (typeof raw === "boolean") return raw;
  const word = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (word === "true" || word === "yes") return true;
  return word === "false" || word === "no" ? false : undefined;
}
