import { textFrag, textMatches, textOperators } from "./_util";
import type { PropertyCore } from "./registry.types";

export type UrlConfig = { showFullUrl: boolean };
export type UrlValue = string;

export const urlProperty: PropertyCore<UrlConfig, UrlValue> = {
  id: "url",
  label: "URL",
  icon: "Link",
  group: "basic",
  defaultConfig: () => ({ showFullUrl: true }),
  empty: () => "",
  isEmpty: (v) => !v,
  toText: (v) => v ?? "",
  parse: (input) => input.trim(),
  validate: (v) => {
    if (v == null || v === "") return { ok: true, value: "" };
    if (typeof v !== "string") return { ok: false, error: "URL must be text" };
    const s = v.trim();
    try {
      const u = new URL(s.includes("://") ? s : `https://${s}`);
      if (!["http:", "https:", "mailto:"].includes(u.protocol))
        return { ok: false, error: "Only http, https and mailto links are allowed" };
      return { ok: true, value: s };
    } catch {
      return { ok: false, error: "Not a valid URL" };
    }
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
