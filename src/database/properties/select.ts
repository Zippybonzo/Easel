import { selectOperators, textFrag, textMatches } from "./_util";
import type { PropertyCore } from "./registry.types";

export type SelectConfig = { sortMode?: "manual" | "alphabetical" };
export type SelectValue = string | null;

export const selectProperty: PropertyCore<SelectConfig, SelectValue> = {
  id: "select",
  label: "Select",
  icon: "ChevronDownCircle",
  group: "basic",
  hasOptions: true,
  defaultConfig: () => ({ sortMode: "manual" }),
  empty: () => null,
  isEmpty: (v) => !v,
  toText: (v, _cfg, ctx) => ctx?.options?.find((o) => o.id === v)?.name ?? "",
  parse: (input, _cfg, ctx) => {
    const name = input.trim();
    if (!name) return null;
    const found = ctx?.options?.find((o) => o.name.toLowerCase() === name.toLowerCase());
    return found ? found.id : `new:${name}`;
  },
  validate: (v) =>
    v === null || v === undefined || v === ""
      ? { ok: true, value: null }
      : typeof v === "string"
        ? { ok: true, value: v }
        : { ok: false, error: "Select must be an option id" },
  serialise: (v, _cfg, ctx) => ({
    json: v,
    text: ctx?.options?.find((o) => o.id === v)?.name ?? null,
    number: null,
    date: null,
    dateEnd: null,
  }),
  filterOperators: selectOperators,
  compile: (ctx) => {
    const a = `${ctx.alias}.value_json`;
    switch (ctx.operator) {
      case "is":
        return { sql: `json_extract(${a}, '$') = ?`, params: [String(ctx.operand ?? "")] };
      case "is_not":
        return {
          sql: `(${a} IS NULL OR json_extract(${a}, '$') <> ?)`,
          params: [String(ctx.operand ?? "")],
        };
      case "is_empty":
        return { sql: `(${a} IS NULL OR json_extract(${a}, '$') IS NULL)`, params: [] };
      case "is_not_empty":
        return { sql: `(${a} IS NOT NULL AND json_extract(${a}, '$') IS NOT NULL)`, params: [] };
      default:
        return textFrag(ctx);
    }
  },
  matches: (v, ctx) => {
    const operand = String(ctx.operand ?? "");
    switch (ctx.operator) {
      case "is":
        return (v ?? "") === operand;
      case "is_not":
        return (v ?? "") !== operand;
      case "is_empty":
        return !v;
      case "is_not_empty":
        return !!v;
      default:
        return textMatches(ctx.options?.find((o) => o.id === v)?.name ?? "", ctx);
    }
  },
  sortKey: (v, _cfg, ctx) => {
    const idx = ctx?.options?.findIndex((o) => o.id === v) ?? -1;
    return idx < 0 ? Number.MAX_SAFE_INTEGER : idx;
  },
  aggregations: [
    "none",
    "count_all",
    "count_values",
    "count_unique_values",
    "count_empty",
    "count_not_empty",
    "percent_empty",
    "percent_not_empty",
    "percent_per_group",
  ],
  groupKeys: (v) => [{ key: v ?? "", label: v ?? "Empty" }],
  formSupported: true,
};
