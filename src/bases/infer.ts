import type { FieldType } from "./types";
import { compactTimestamp, normaliseDate, parseNumberText, splitList } from "./values";

export type Inference = {
  type: FieldType;
  includeTime?: boolean;
  options?: string[];
  precision?: number;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const URL_RE = /^(https?:\/\/|www\.)[^\s]+$/i;
const PHONE = /^\+?[\d\s().-]{7,20}$/;
const BOOL = new Set(["true", "false", "yes", "no", "y", "n", "checked", "unchecked", "✓", "x"]);
const CURRENCY = /^\(?-?[$€£¥₹]\s?-?[\d,]+(\.\d+)?\)?$/;
const PERCENT = /^-?[\d,]+(\.\d+)?\s?%$/;

/**
 * Guesses a field type from a column's sample values. Every non-empty sample must agree
 * with a type for it to win, so one stray value falls back to text rather than losing data.
 */
export function inferType(samples: string[]): Inference {
  const values = samples
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 500);
  if (!values.length) return { type: "text" };
  const all = (test: (v: string) => boolean) => values.every(test);

  if (all((v) => BOOL.has(v.toLowerCase())) && values.some((v) => !/^[xyn]$/i.test(v)))
    return { type: "checkbox" };
  if (all((v) => PERCENT.test(v))) return { type: "percent" };
  if (all((v) => CURRENCY.test(v))) return { type: "currency", precision: 2 };
  // Fourteen digits that every time spell a real date and time are a timestamp, not a count.
  if (all((v) => /^\d{14}$/.test(v) && compactTimestamp(v) !== null))
    return { type: "date", includeTime: true };
  if (all((v) => parseNumberText(v) !== null && !/^0\d/.test(v.replace(/^-/, "")))) {
    const decimals = Math.max(
      ...values.map((v) => (v.split(".")[1] ?? "").replace(/\D/g, "").length),
    );
    return { type: "number", precision: Math.min(decimals, 8) };
  }
  if (
    all(
      (v) =>
        /\d/.test(v) &&
        v.length >= 6 &&
        normaliseDate(v, true) !== null &&
        !/^\d+(\.\d+)?$/.test(v),
    )
  ) {
    const includeTime = values.some((v) => /\d{1,2}:\d{2}/.test(v));
    return { type: "date", includeTime };
  }
  if (all((v) => EMAIL.test(v))) return { type: "email" };
  if (all((v) => URL_RE.test(v))) return { type: "url" };
  if (all((v) => PHONE.test(v) && v.replace(/\D/g, "").length >= 7)) return { type: "phone" };
  if (values.some((v) => v.length > 200 || v.includes("\n"))) return { type: "long_text" };

  // Few distinct short values across many rows reads as a category.
  const distinct = new Map<string, number>();
  for (const v of values) distinct.set(v, (distinct.get(v) ?? 0) + 1);
  if (
    values.length >= 8 &&
    distinct.size <= Math.max(2, Math.min(20, values.length / 4)) &&
    all((v) => v.length <= 60)
  ) {
    return { type: "single_select", options: [...distinct.keys()] };
  }
  const listy = values.filter((v) => v.includes(",")).length;
  if (values.length >= 8 && listy >= values.length / 3) {
    const parts = new Set(values.flatMap((v) => splitList(v)));
    if (parts.size <= 30 && [...parts].every((p) => p.length <= 40))
      return { type: "multi_select", options: [...parts] };
  }
  return { type: "text" };
}
