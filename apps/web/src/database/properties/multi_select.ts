import { arrayMatches, jsonArrayFrag, multiOperators } from "./_util";
import type { PropertyCore } from "./registry.types";

export type MultiSelectConfig = { sortMode?: "manual" | "alphabetical" };
export type MultiSelectValue = string[];

export const multiSelectProperty: PropertyCore<MultiSelectConfig, MultiSelectValue> = {
  id: "multi_select",
  label: "Multi-select",
  icon: "List",
  group: "basic",
  hasOptions: true,
  defaultConfig: () => ({ sortMode: "manual" }),
  empty: () => [],
  isEmpty: (v) => !v || v.length === 0,
  toText: (v, _cfg, ctx) =>
    (v ?? [])
      .map((id) => ctx?.options?.find((o) => o.id === id)?.name ?? "")
      .filter(Boolean)
      .join(", "),
  parse: (input, _cfg, ctx) => {
    if (!input.trim()) return [];
    return input
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name) => {
        const found = ctx?.options?.find((o) => o.name.toLowerCase() === name.toLowerCase());
        return found ? found.id : `new:${name}`;
      });
  },
  validate: (v) => {
    if (v === null || v === undefined) return { ok: true, value: [] };
    if (Array.isArray(v) && v.every((x) => typeof x === "string"))
      return { ok: true, value: v as string[] };
    return { ok: false, error: "Multi-select must be a list of option ids" };
  },
  serialise: (v, _cfg, ctx) => ({
    json: v ?? [],
    text: (v ?? [])
      .map((id) => ctx?.options?.find((o) => o.id === id)?.name ?? "")
      .filter(Boolean)
      .join(", "),
    number: (v ?? []).length,
    date: null,
    dateEnd: null,
  }),
  filterOperators: multiOperators,
  compile: (ctx) => jsonArrayFrag(ctx),
  matches: (v, ctx) => arrayMatches(v, ctx),
  sortKey: (v, _cfg, ctx) =>
    (v ?? [])
      .map((id) => ctx?.options?.find((o) => o.id === id)?.name ?? "")
      .sort()
      .join(",")
      .toLowerCase(),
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
  groupKeys: (v) =>
    (v ?? []).length ? v.map((id) => ({ key: id, label: id })) : [{ key: "", label: "Empty" }],
  formSupported: true,
};
