import {
  arrayMatches,
  dateFrag,
  dateMatches,
  dateOperators,
  jsonArrayFrag,
  multiOperators,
  resolveMe,
} from "./_util";
import { formatDateValue } from "./date";
import type { PropertyCore } from "./registry.types";

export type TimeMetaConfig = { dateFormat: string; timeFormat: string };
export type TimeMetaValue = string | null;

const timeMeta = (id: "created_time" | "last_edited_time", label: string, icon: string) =>
  ({
    id,
    label,
    icon,
    group: "computed",
    isComputed: true,
    defaultConfig: () => ({ dateFormat: "default", timeFormat: "default" }),
    empty: () => null,
    isEmpty: (v: TimeMetaValue) => !v,
    toText: (v: TimeMetaValue, cfg?: Partial<TimeMetaConfig>) =>
      v
        ? formatDateValue(
            { start: v, hasTime: true },
            {
              dateFormat: (cfg?.dateFormat ?? "default") as any,
              timeFormat: (cfg?.timeFormat ?? "default") as any,
            },
          )
        : "",
    toDate: (v: TimeMetaValue) => (v ? { start: v } : null),
    toNumber: (v: TimeMetaValue) => (v ? new Date(v).getTime() : null),
    parse: () => undefined,
    validate: (v: unknown) => ({ ok: true as const, value: (v ?? null) as TimeMetaValue }),
    serialise: (v: TimeMetaValue) => ({
      json: v,
      text: v ?? null,
      number: v ? new Date(v).getTime() : null,
      date: v ?? null,
      dateEnd: null,
    }),
    filterOperators: dateOperators,
    compile: (ctx: any) => dateFrag(ctx),
    matches: (v: TimeMetaValue, ctx: any) => dateMatches(v, ctx),
    sortKey: (v: TimeMetaValue) => (v ? new Date(v).getTime() : null),
    aggregations: [
      "none",
      "count_all",
      "count_values",
      "count_unique_values",
      "earliest_date",
      "latest_date",
      "date_range",
    ],
  }) as PropertyCore<TimeMetaConfig, TimeMetaValue>;

export const createdTimeProperty = timeMeta("created_time", "Created time", "Clock");
export const lastEditedTimeProperty = timeMeta("last_edited_time", "Last edited time", "History");

export type UserMetaValue = string[];

const userMeta = (id: "created_by" | "last_edited_by", label: string, icon: string) =>
  ({
    id,
    label,
    icon,
    group: "computed",
    isComputed: true,
    defaultConfig: () => ({}),
    empty: () => [],
    isEmpty: (v: UserMetaValue) => !v || v.length === 0,
    toText: (v: UserMetaValue, _c: any, ctx: any) =>
      (v ?? []).map((uid) => ctx?.users?.get(uid)?.name ?? uid).join(", "),
    parse: () => undefined,
    validate: (v: unknown) => ({
      ok: true as const,
      value: (Array.isArray(v) ? v : v ? [String(v)] : []) as UserMetaValue,
    }),
    serialise: (v: UserMetaValue, _c: any, ctx: any) => ({
      json: v ?? [],
      text: (v ?? []).map((uid) => ctx?.users?.get(uid)?.name ?? uid).join(", "),
      number: null,
      date: null,
      dateEnd: null,
    }),
    filterOperators: multiOperators,
    compile: (ctx: any) => jsonArrayFrag({ ...ctx, operand: resolveMe(ctx.operand, ctx.userId) }),
    matches: (v: UserMetaValue, ctx: any) =>
      arrayMatches(v, { ...ctx, operand: resolveMe(ctx.operand, ctx.userId) }),
    sortKey: (v: UserMetaValue, _c: any, ctx: any) =>
      (v ?? []).map((uid) => ctx?.users?.get(uid)?.name ?? uid).join(","),
    aggregations: ["none", "count_all", "count_values", "count_unique_values"],
    groupKeys: (v: UserMetaValue) =>
      (v ?? []).length ? v.map((uid) => ({ key: uid, label: uid })) : [{ key: "", label: "Empty" }],
  }) as PropertyCore<Record<string, never>, UserMetaValue>;

export const createdByProperty = userMeta("created_by", "Created by", "UserPlus");
export const lastEditedByProperty = userMeta("last_edited_by", "Last edited by", "UserCog");
