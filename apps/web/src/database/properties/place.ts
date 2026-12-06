import { textFrag, textMatches, textOperators } from "./_util";
import type { PropertyCore } from "./registry.types";

export type PlaceConfig = Record<string, never>;
export type PlaceValue = { name: string; lat: number; lng: number; address?: string } | null;

export const placeProperty: PropertyCore<PlaceConfig, PlaceValue> = {
  id: "place",
  label: "Place",
  icon: "MapPin",
  group: "advanced",
  defaultConfig: () => ({}) as PlaceConfig,
  empty: () => null,
  isEmpty: (v) => !v,
  toText: (v) => (v ? (v.address ? `${v.name} — ${v.address}` : v.name) : ""),
  parse: (input) => (input.trim() ? { name: input.trim(), lat: 0, lng: 0 } : null),
  validate: (v) => {
    if (v == null || v === "") return { ok: true, value: null };
    const o = v as any;
    if (typeof o?.name !== "string") return { ok: false, error: "Place needs a name" };
    const lat = Number(o.lat);
    const lng = Number(o.lng);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90)
      return { ok: false, error: "Invalid latitude" };
    if (!Number.isFinite(lng) || lng < -180 || lng > 180)
      return { ok: false, error: "Invalid longitude" };
    return { ok: true, value: { name: o.name, lat, lng, address: o.address } };
  },
  serialise: (v) => ({
    json: v,
    text: v ? [v.name, v.address].filter(Boolean).join(" — ") : null,
    number: null,
    date: null,
    dateEnd: null,
  }),
  filterOperators: textOperators,
  compile: (ctx) => textFrag(ctx),
  matches: (v, ctx) => textMatches(v ? [v.name, v.address].filter(Boolean).join(" — ") : "", ctx),
  sortKey: (v) => (v?.name ?? "").toLowerCase(),
  aggregations: ["none", "count_all", "count_values", "count_empty", "count_not_empty"],
  formSupported: false,
};
