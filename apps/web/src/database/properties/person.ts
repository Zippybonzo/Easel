import { arrayMatches, jsonArrayFrag, multiOperators, resolveMe } from "./_util";
import type { PropertyCore } from "./registry.types";

export type PersonConfig = { limit: "single" | "multiple"; notifyOnAssign: boolean };
export type PersonValue = string[];

export const personProperty: PropertyCore<PersonConfig, PersonValue> = {
  id: "person",
  label: "Person",
  icon: "User",
  group: "basic",
  defaultConfig: () => ({ limit: "multiple", notifyOnAssign: true }),
  empty: () => [],
  isEmpty: (v) => !v || v.length === 0,
  toText: (v, _cfg, ctx) =>
    (v ?? [])
      .map((id) => ctx?.users?.get(id)?.name ?? "")
      .filter(Boolean)
      .join(", "),
  parse: (input, _cfg, ctx) => {
    if (!input.trim()) return [];
    const names = input.split(",").map((s) => s.trim().toLowerCase());
    const ids: string[] = [];
    ctx?.users?.forEach((u, id) => {
      if (names.includes(u.name.toLowerCase())) ids.push(id);
    });
    return ids;
  },
  validate: (v) => {
    if (v == null) return { ok: true, value: [] };
    if (typeof v === "string") return { ok: true, value: [v] };
    if (Array.isArray(v) && v.every((x) => typeof x === "string"))
      return { ok: true, value: v as string[] };
    return { ok: false, error: "Person must be a list of user ids" };
  },
  serialise: (v, _cfg, ctx) => ({
    json: v ?? [],
    text: (v ?? [])
      .map((id) => ctx?.users?.get(id)?.name ?? id)
      .filter(Boolean)
      .join(", "),
    number: (v ?? []).length,
    date: null,
    dateEnd: null,
  }),
  filterOperators: multiOperators,
  compile: (ctx) => jsonArrayFrag({ ...ctx, operand: resolveMe(ctx.operand, ctx.userId) }),
  matches: (v, ctx) => arrayMatches(v, { ...ctx, operand: resolveMe(ctx.operand, ctx.userId) }),
  sortKey: (v, _cfg, ctx) =>
    (v ?? [])
      .map((id) => ctx?.users?.get(id)?.name ?? id)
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
    (v ?? []).length ? v.map((id) => ({ key: id, label: id })) : [{ key: "", label: "No Person" }],
  formSupported: true,
};
