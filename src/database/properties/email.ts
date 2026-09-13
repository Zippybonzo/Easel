import { textFrag, textMatches, textOperators } from "./_util";
import type { PropertyCore } from "./registry.types";

export type EmailConfig = Record<string, never>;
export type EmailValue = string;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const emailProperty: PropertyCore<EmailConfig, EmailValue> = {
  id: "email",
  label: "Email",
  icon: "Mail",
  group: "basic",
  defaultConfig: () => ({}) as EmailConfig,
  empty: () => "",
  isEmpty: (v) => !v,
  toText: (v) => v ?? "",
  parse: (input) => input.trim(),
  validate: (v) => {
    if (v == null || v === "") return { ok: true, value: "" };
    if (typeof v !== "string") return { ok: false, error: "Email must be text" };
    return EMAIL_RE.test(v.trim())
      ? { ok: true, value: v.trim() }
      : { ok: false, error: "Not a valid email address" };
  },
  serialise: (v) => ({ json: v ?? "", text: v ?? "", number: null, date: null, dateEnd: null }),
  filterOperators: textOperators,
  compile: (ctx) => textFrag(ctx),
  matches: (v, ctx) => textMatches(v ?? "", ctx),
  sortKey: (v) => (v ?? "").toLowerCase(),
  aggregations: [
    "none",
    "count_all",
    "count_values",
    "count_unique_values",
    "count_empty",
    "count_not_empty",
    "percent_empty",
    "percent_not_empty",
  ],
  formSupported: true,
};
