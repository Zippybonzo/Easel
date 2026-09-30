import { propertyType } from "./properties/registry";
import type { LookupCtx } from "./properties/registry.types";
import type { PropertyDTO, RowDTO, SortSpec } from "./types";

const isNull = (v: unknown): v is null | undefined => v === null || v === undefined;

const cmp = (a: string | number | null, b: string | number | null): number => {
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
  const keyed = rows.map((row) => ({
    row,
    keys: sorts.map((s) => {
      const prop = properties.get(s.property);
      if (!prop) return null;
      const core = propertyType(prop.type);
      const ctx = { ...lookup, options: prop.options, property: prop } as LookupCtx;
      const key = core.sortKey(row.values[prop.id] ?? core.empty(), prop.config, ctx);
      return key === "" ? null : key;
    }),
  }));
  return keyed
    .sort((a, b) => {
      for (let i = 0; i < sorts.length; i++) {
        if (!properties.get(sorts[i]!.property)) continue;
        const ka = a.keys[i] ?? null;
        const kb = b.keys[i] ?? null;
        if (isNull(ka) || isNull(kb)) {
          if (isNull(ka) && isNull(kb)) continue;
          return isNull(ka) ? 1 : -1;
        }
        const r = cmp(ka, kb);
        if (r !== 0) return sorts[i]!.direction === "desc" ? -r : r;
      }
      return a.row.sortIndex - b.row.sortIndex || a.row.id.localeCompare(b.row.id);
    })
    .map((k) => k.row);
}

export type SqlSortKind = "number" | "date" | "option" | "js";

const MAX_SQL_OPTIONS = 60;

export function sqlSortKind(prop: PropertyDTO): SqlSortKind {
  switch (prop.type) {
    case "number":
    case "unique_id":
    case "checkbox":
      return "number";
    case "date":
    case "created_time":
    case "last_edited_time":
      return "date";
    case "select":
    case "status":
      return (prop.options?.length ?? 0) <= MAX_SQL_OPTIONS ? "option" : "js";
    case "formula":
      if (prop.config?.resultType === "number" || prop.config?.resultType === "boolean")
        return "number";
      if (prop.config?.resultType === "date") return "date";
      return "js";
    default:
      return "js";
  }
}

export const sortsNeedJs = (sorts: SortSpec[], props: Map<string, PropertyDTO>): boolean =>
  sorts.some((s) => {
    const prop = props.get(s.property);
    return !!prop && sqlSortKind(prop) === "js";
  });

export function sqlSortTerm(
  prop: PropertyDTO,
  alias: string,
  direction: "asc" | "desc",
): { sql: string; params: unknown[] } | null {
  const dir = direction === "desc" ? "DESC" : "ASC";
  switch (sqlSortKind(prop)) {
    case "number":
      return { sql: `${alias}.value_number IS NULL, ${alias}.value_number ${dir}`, params: [] };
    case "date":
      return { sql: `${alias}.value_date IS NULL, ${alias}.value_date ${dir}`, params: [] };
    case "option": {
      const options = prop.options ?? [];
      const quote = (v: string) => `'${v.replace(/'/g, "''")}'`;
      const whens = options.map((o, i) => `WHEN ${quote(o.id)} THEN ${i}`).join(" ");
      const fallback = direction === "desc" ? -1 : 1_000_000;
      return {
        sql: `CASE json_extract(${alias}.value_json, '$') ${whens} ELSE ${fallback} END ${dir}`,
        params: [],
      };
    }
    default:
      return null;
  }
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
