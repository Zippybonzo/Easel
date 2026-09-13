import { numberFrag, numberMatches, numberOperators, textMatches, textOperators } from "./_util";
import type { PropertyCore } from "./registry.types";

export type UniqueIdConfig = { prefix: string };
export type UniqueIdValue = { prefix: string; number: number } | null;

export const formatUniqueId = (v: UniqueIdValue) =>
  !v ? "" : v.prefix ? `${v.prefix}-${v.number}` : String(v.number);

export const uniqueIdProperty: PropertyCore<UniqueIdConfig, UniqueIdValue> = {
  id: "unique_id",
  label: "ID",
  icon: "Fingerprint",
  group: "computed",
  isComputed: true,
  defaultConfig: () => ({ prefix: "" }),
  empty: () => null,
  isEmpty: (v) => !v,
  toText: (v) => formatUniqueId(v),
  toNumber: (v) => v?.number ?? null,
  parse: (input, cfg) => {
    const n = Number(input.replace(/^.*-/, ""));
    return Number.isFinite(n) ? { prefix: cfg.prefix, number: n } : undefined;
  },
  validate: (v) => {
    if (v == null) return { ok: true, value: null };
    const o = v as any;
    return typeof o?.number === "number"
      ? { ok: true, value: { prefix: String(o.prefix ?? ""), number: o.number } }
      : { ok: false, error: "ID must have a number" };
  },
  serialise: (v) => ({
    json: v,
    text: formatUniqueId(v),
    number: v?.number ?? null,
    date: null,
    dateEnd: null,
  }),
  filterOperators: [...numberOperators, ...textOperators] as any,
  compile: (ctx) => numberFrag(ctx),
  matches: (v, ctx) =>
    typeof ctx.operand === "number"
      ? numberMatches(v?.number ?? null, ctx)
      : textMatches(formatUniqueId(v), ctx),
  sortKey: (v) => v?.number ?? null,
  aggregations: ["none", "count_all", "count_values", "min", "max", "range"],
};
