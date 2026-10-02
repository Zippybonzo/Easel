import { propertyType } from "../properties/registry";
import type { PropertyDTO, RowDTO } from "../types";

export type CellPatch = { pageId: string; values: Record<string, unknown> };
export type BulkEditor = "popover" | "toggle" | "field";

const LIST_TYPES = new Set(["multi_select", "person", "relation"]);
const EDITORS: Record<string, BulkEditor> = {
  status: "popover",
  select: "popover",
  multi_select: "popover",
  person: "popover",
  date: "popover",
  relation: "popover",
  checkbox: "toggle",
  text: "field",
  number: "field",
  url: "field",
  email: "field",
  phone: "field",
};
const QUICK = new Set(["status", "select", "multi_select", "person", "date", "relation"]);

/** How the bulk bar edits a property on many rows at once, or null if it cannot. */
export const bulkEditorOf = (property: PropertyDTO): BulkEditor | null =>
  EDITORS[property.type] ?? null;

/** Whether the bulk bar and row menu can set this property on many rows. */
export const bulkEditable = (property: PropertyDTO) =>
  !!bulkEditorOf(property) && !propertyType(property.type).isComputed;

/** Properties worth a button of their own on the bulk bar, in the order given. */
export const quickProperties = (properties: readonly PropertyDTO[], limit = 5) =>
  properties.filter((p) => QUICK.has(p.type)).slice(0, limit);

const listOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

const emptyOf = (property: PropertyDTO): unknown =>
  LIST_TYPES.has(property.type) ? [] : property.type === "checkbox" ? false : null;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * What a property editor shows for several rows: the value they all share, or
 * for list properties the entries every row has, so ticking or unticking one
 * reads as "add to all" or "remove from all".
 */
export function commonValue(property: PropertyDTO, rows: readonly RowDTO[]): unknown {
  if (!rows.length) return emptyOf(property);
  const values = rows.map((row) => row.values[property.id]);
  if (LIST_TYPES.has(property.type)) {
    const [first, ...rest] = values.map(listOf);
    const sets = rest.map((list) => new Set(list));
    return (first ?? []).filter((id) => sets.every((set) => set.has(id)));
  }
  if (property.type === "checkbox") return values.every((v) => v === true);
  return values.every((v) => same(v, values[0])) ? (values[0] ?? null) : emptyOf(property);
}

/**
 * The writes that move every row from the value the editor showed (`previous`)
 * to the one picked (`next`). List properties apply only the difference, so
 * entries a row has on its own survive; other properties take `next` as is.
 * Rows that already hold the result are skipped.
 */
export function bulkPatches(
  property: PropertyDTO,
  rows: readonly RowDTO[],
  previous: unknown,
  next: unknown,
): CellPatch[] {
  const out: CellPatch[] = [];
  if (LIST_TYPES.has(property.type)) {
    const before = new Set(listOf(previous));
    const after = listOf(next);
    const added = after.filter((id) => !before.has(id));
    const removed = new Set([...before].filter((id) => !after.includes(id)));
    for (const row of rows) {
      const current = listOf(row.values[property.id]);
      const result = [
        ...current.filter((id) => !removed.has(id)),
        ...added.filter((id) => !current.includes(id)),
      ];
      const single = property.type === "person" && property.config?.limit === "single";
      const value = single ? result.slice(-1) : result;
      if (!same(value, current)) out.push({ pageId: row.id, values: { [property.id]: value } });
    }
    return out;
  }
  for (const row of rows)
    if (!same(row.values[property.id], next))
      out.push({ pageId: row.id, values: { [property.id]: next ?? null } });
  return out;
}
