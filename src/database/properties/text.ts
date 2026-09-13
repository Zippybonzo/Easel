import { inlineToPlain, plainToInline } from "@/lib/rich-text";
import { textFrag, textMatches, textOperators } from "./_util";
import type { PropertyCore } from "./registry.types";

export type TextConfig = Record<string, never>;
export type TextValue = any[];

export const textProperty: PropertyCore<TextConfig, TextValue> = {
  id: "text",
  label: "Text",
  icon: "AlignLeft",
  group: "basic",
  defaultConfig: () => ({}) as TextConfig,
  empty: () => [],
  isEmpty: (v) => inlineToPlain(v).trim() === "",
  toText: (v) => inlineToPlain(v),
  parse: (input) => plainToInline(input),
  validate: (v) =>
    v == null || Array.isArray(v)
      ? { ok: true, value: (v ?? []) as TextValue }
      : typeof v === "string"
        ? { ok: true, value: plainToInline(v) }
        : { ok: false, error: "Text must be rich text" },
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
