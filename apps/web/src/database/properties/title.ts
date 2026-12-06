import { inlineToPlain, plainToInline } from "@/lib/rich-text";
import { textFrag, textMatches, textOperators } from "./_util";
import type { PropertyCore } from "./registry.types";

export type TitleConfig = Record<string, never>;
export type TitleValue = any[];

export const titleProperty: PropertyCore<TitleConfig, TitleValue> = {
  id: "title",
  label: "Title",
  icon: "Type",
  group: "basic",
  defaultConfig: () => ({}) as TitleConfig,
  empty: () => [],
  isEmpty: (v) => inlineToPlain(v).trim() === "",
  toText: (v) => inlineToPlain(v),
  parse: (input) => plainToInline(input),
  validate: (v) =>
    Array.isArray(v) || v == null
      ? { ok: true, value: (v ?? []) as TitleValue }
      : typeof v === "string"
        ? { ok: true, value: plainToInline(v) }
        : { ok: false, error: "Title must be rich text" },
  serialise: (v) => ({
    json: v ?? [],
    text: inlineToPlain(v),
    number: null,
    date: null,
    dateEnd: null,
  }),
  filterOperators: textOperators,
  compile: (ctx) => textFrag(ctx),
  matches: (v, ctx) => textMatches(inlineToPlain(v), ctx),
  sortKey: (v) => inlineToPlain(v).toLowerCase(),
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
