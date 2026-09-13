import { textFrag, textMatches, textOperators } from "./_util";
import type { PropertyCore } from "./registry.types";

export type PhoneConfig = Record<string, never>;
export type PhoneValue = string;

export const phoneProperty: PropertyCore<PhoneConfig, PhoneValue> = {
  id: "phone",
  label: "Phone",
  icon: "Phone",
  group: "basic",
  defaultConfig: () => ({}) as PhoneConfig,
  empty: () => "",
  isEmpty: (v) => !v,
  toText: (v) => v ?? "",
  parse: (input) => input.trim(),
  validate: (v) => {
    if (v == null || v === "") return { ok: true, value: "" };
    if (typeof v !== "string") return { ok: false, error: "Phone must be text" };
    return /^[+0-9().\-\s]{4,32}$/.test(v.trim())
      ? { ok: true, value: v.trim() }
      : { ok: false, error: "Not a valid phone number" };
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
