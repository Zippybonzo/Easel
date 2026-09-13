import { propertyType } from "./properties/registry";
import type { LookupCtx } from "./properties/registry.types";
import type { PropertyDTO, RowDTO, SortSpec } from "./types";

const cmp = (a: string | number | null, b: string | number | null): number => {
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : 1;
  if (b === null || b === undefined) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), "en", { numeric: true, sensitivity: "base" });
};

export function sortRows(
  rows: RowDTO[],
  sorts: SortSpec[],
  properties: Map<string, PropertyDTO>,
  lookup?: LookupCtx,
): RowDTO[] {
  if (!sorts.length) return [...rows].sort((a, b) => a.sortIndex - b.sortIndex);
  return [...rows].sort((a, b) => {
    for (const s of sorts) {
      const prop = properties.get(s.property);
      if (!prop) continue;
      const core = propertyType(prop.type);
      const ctx = { ...lookup, options: prop.options, property: prop } as LookupCtx;
      const ka = core.sortKey(a.values[prop.id] ?? core.empty(), prop.config, ctx);
      const kb = core.sortKey(b.values[prop.id] ?? core.empty(), prop.config, ctx);
      const r = cmp(ka, kb);
      if (r !== 0) return s.direction === "desc" ? -r : r;
    }
    return a.sortIndex - b.sortIndex;
  });
}

export function sortColumnForSql(prop: PropertyDTO): string | null {
  const core = propertyType(prop.type);
  if (prop.type === "title") return "p.title";
  if (core.toNumber && ["number", "unique_id"].includes(prop.type)) return "value_number";
  if (core.toDate && ["date", "created_time", "last_edited_time"].includes(prop.type))
    return "value_date";
  if (prop.type === "checkbox") return "value_number";
  if (prop.type === "formula") {
    if (prop.config?.resultType === "number" || prop.config?.resultType === "boolean")
      return "value_number";
    if (prop.config?.resultType === "date") return "value_date";
    return "value_text";
  }
  if (["select", "status", "multi_select", "person", "relation", "files"].includes(prop.type))
    return "value_text";
  return "value_text";
}

export const toggleSortDirection = (d: "asc" | "desc"): "asc" | "desc" =>
  d === "asc" ? "desc" : "asc";

export function sortLabel(prop: PropertyDTO, direction: "asc" | "desc"): string {
  const numeric = ["number", "unique_id"].includes(prop.type);
  const dated = ["date", "created_time", "last_edited_time"].includes(prop.type);
  if (numeric) return direction === "asc" ? "1 → 9" : "9 → 1";
  if (dated) return direction === "asc" ? "Earliest → Latest" : "Latest → Earliest";
  if (prop.type === "checkbox")
    return direction === "asc" ? "Unchecked → Checked" : "Checked → Unchecked";
  return direction === "asc" ? "A → Z" : "Z → A";
}
