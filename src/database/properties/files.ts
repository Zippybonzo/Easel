import { arrayMatches, jsonArrayFrag, multiOperators } from "./_util";
import type { PropertyCore } from "./registry.types";

export type FilesConfig = { accept?: string[]; maxCount?: number; maxSizeBytes?: number };
export type FilesValue = string[];

export const filesProperty: PropertyCore<FilesConfig, FilesValue> = {
  id: "files",
  label: "Files & media",
  icon: "Paperclip",
  group: "basic",
  defaultConfig: () => ({}),
  empty: () => [],
  isEmpty: (v) => !v || v.length === 0,
  toText: (v, _cfg, ctx) =>
    (v ?? [])
      .map((id) => ctx?.files?.get(id)?.name ?? "")
      .filter(Boolean)
      .join(", "),
  parse: () => undefined,
  validate: (v) => {
    if (v == null) return { ok: true, value: [] };
    if (Array.isArray(v) && v.every((x) => typeof x === "string"))
      return { ok: true, value: v as string[] };
    return { ok: false, error: "Files must be a list of file ids" };
  },
  serialise: (v, _cfg, ctx) => ({
    json: v ?? [],
    text: (v ?? []).map((id) => ctx?.files?.get(id)?.name ?? id).join(", "),
    number: (v ?? []).length,
    date: null,
    dateEnd: null,
  }),
  filterOperators: multiOperators,
  compile: (ctx) => jsonArrayFrag(ctx),
  matches: (v, ctx) => arrayMatches(v, ctx),
  sortKey: (v) => (v ?? []).length,
  aggregations: [
    "none",
    "count_all",
    "count_values",
    "count_empty",
    "count_not_empty",
    "percent_empty",
    "percent_not_empty",
  ],
  formSupported: true,
};
