import { selectOperators } from "./_util";
import type { PropertyCore } from "./registry.types";

export type StatusConfig = { defaultOptionId?: string | null; showAs?: "chip" | "checkbox" };
export type StatusValue = string | null;

export const statusProperty: PropertyCore<StatusConfig, StatusValue> = {
  id: "status",
  label: "Status",
  icon: "CircleDashed",
  group: "basic",
  hasOptions: true,
  defaultConfig: () => ({ defaultOptionId: null, showAs: "chip" }),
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
        : { ok: false, error: "Status must be an option id" },
  serialise: (v, _cfg, ctx) => ({
    json: v,
    text: ctx?.options?.find((o) => o.id === v)?.name ?? null,
    number: null,
    date: null,
    dateEnd: null,
  }),
  filterOperators: [...selectOperators, "group_is", "group_is_not"],
  compile: (ctx) => {
    const a = `${ctx.alias}.value_json`;
    const groupIds = (ids: string[]) => ids.map(() => "?").join(",");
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
      case "group_is":
      case "group_is_not": {
        const ids = (ctx.options ?? []).filter((o) => o.group === ctx.operand).map((o) => o.id);
        if (!ids.length) return { sql: ctx.operator === "group_is" ? "0" : "1", params: [] };
        const inSql = `json_extract(${a}, '$') IN (${groupIds(ids)})`;
        return ctx.operator === "group_is"
          ? { sql: inSql, params: ids }
          : { sql: `(${a} IS NULL OR NOT ${inSql})`, params: ids };
      }
      default:
        return null;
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
      case "group_is":
        return ctx.options?.find((o) => o.id === v)?.group === operand;
      case "group_is_not":
        return ctx.options?.find((o) => o.id === v)?.group !== operand;
      default:
        return true;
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
  groupKeys: (v) => [{ key: v ?? "", label: v ?? "No Status" }],
  formSupported: true,
};
