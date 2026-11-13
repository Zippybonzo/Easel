import { arrayMatches, multiOperators } from "./_util";
import type { PropertyCore } from "./registry.types";

export type RelationConfig = {
  targetDatabaseId: string | null;
  twoWay: boolean;
  syncedPropertyId?: string | null;
  limit: "single" | "multiple";
};
export type RelationValue = string[];

export const relationProperty: PropertyCore<RelationConfig, RelationValue> = {
  id: "relation",
  label: "Relation",
  icon: "ArrowUpRight",
  group: "advanced",
  defaultConfig: () => ({
    targetDatabaseId: null,
    twoWay: false,
    syncedPropertyId: null,
    limit: "multiple",
  }),
  empty: () => [],
  isEmpty: (v) => !v || v.length === 0,
  toText: (v, _cfg, ctx) =>
    (v ?? [])
      .filter((id) => !ctx?.pages?.get(id)?.archived)
      .map((id) => ctx?.pages?.get(id)?.title ?? "")
      .filter(Boolean)
      .join(", "),
  parse: (input, _cfg, ctx) => {
    if (!input.trim()) return [];
    const titles = input.split(",").map((s) => s.trim().toLowerCase());
    const ids: string[] = [];
    ctx?.pages?.forEach((p, id) => {
      if (titles.includes((p.title ?? "").toLowerCase())) ids.push(id);
    });
    return ids;
  },
  validate: (v, cfg) => {
    if (v == null) return { ok: true, value: [] };
    if (Array.isArray(v) && v.every((x) => typeof x === "string")) {
      const ids = [...new Set(v as string[])];
      return { ok: true, value: cfg?.limit === "single" ? ids.slice(-1) : ids };
    }
    return { ok: false, error: "Relation must be a list of page ids" };
  },
  serialise: (v, _cfg, ctx) => ({
    json: v ?? [],
    text: (v ?? [])
      .filter((id) => !ctx?.pages?.get(id)?.archived)
      .map((id) => ctx?.pages?.get(id)?.title ?? id)
      .join(", "),
    number: (v ?? []).length,
    date: null,
    dateEnd: null,
  }),
  filterOperators: multiOperators,
  compile: (ctx) => {
    const a = `${ctx.alias}.value_json`;
    switch (ctx.operator) {
      case "contains":
      case "is":
        return {
          sql: `EXISTS (SELECT 1 FROM json_each(${a}) je WHERE je.value = ?)`,
          params: [String(ctx.operand ?? "")],
        };
      case "does_not_contain":
      case "is_not":
        return {
          sql: `(${a} IS NULL OR NOT EXISTS (SELECT 1 FROM json_each(${a}) je WHERE je.value = ?))`,
          params: [String(ctx.operand ?? "")],
        };
      case "is_empty":
        return { sql: `(${a} IS NULL OR json_array_length(${a}) = 0)`, params: [] };
      case "is_not_empty":
        return { sql: `(${a} IS NOT NULL AND json_array_length(${a}) > 0)`, params: [] };
      default:
        return null;
    }
  },
  matches: (v, ctx) => arrayMatches(v, ctx),
  sortKey: (v, _cfg, ctx) =>
    (v ?? [])
      .map((id) => ctx?.pages?.get(id)?.title ?? id)
      .sort()
      .join(","),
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
};
