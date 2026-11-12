import type { GroupResult, RowDTO } from "../../types";

export const GROUP_HEIGHT = 42;
export const ACTION_HEIGHT = 33;
export const GUTTER_WIDTH = 64;
/** Below this width the table drops its hover gutter, matching `max-sm:` in Tailwind. */
export const NARROW_TABLE_QUERY = "(max-width: 639.98px)";
export const ADD_COLUMN_WIDTH = 40;
export const COLUMN_VIRTUAL_THRESHOLD = 30;

export type GridItem =
  | { kind: "group"; key: string; group: GroupResult; collapsed: boolean }
  | { kind: "row"; key: string; row: RowDTO; section: string; index: number }
  | { kind: "load"; key: string; section: string }
  | { kind: "new"; key: string; section: string };

export type GridSection = { key: string; rows: RowDTO[]; hasMore: boolean };

export function buildSections(
  rows: RowDTO[],
  groups: GroupResult[] | null,
  hasMore: boolean,
): GridSection[] {
  if (!groups) return [{ key: "", rows, hasMore }];
  return groups.map((g) => ({ key: g.key, rows: g.rows ?? [], hasMore: !!g.nextCursor }));
}

export function buildItems(input: {
  sections: GridSection[];
  groups: GroupResult[] | null;
  collapsed: ReadonlySet<string>;
  canCreate: boolean;
}): GridItem[] {
  const items: GridItem[] = [];
  const pushRows = (section: GridSection) => {
    section.rows.forEach((row, index) =>
      items.push({ kind: "row", key: row.id, row, section: section.key, index }),
    );
    if (section.hasMore)
      items.push({ kind: "load", key: `load:${section.key}`, section: section.key });
    if (input.canCreate)
      items.push({ kind: "new", key: `new:${section.key}`, section: section.key });
  };
  if (!input.groups) {
    if (input.sections[0]) pushRows(input.sections[0]);
    return items;
  }
  input.groups.forEach((group, i) => {
    const collapsed = input.collapsed.has(group.key);
    items.push({ kind: "group", key: `group:${group.key}`, group, collapsed });
    const section = input.sections[i];
    if (!collapsed && section) pushRows(section);
  });
  return items;
}

export function itemSizes(
  items: GridItem[],
  rowHeight: number,
  measured?: ReadonlyMap<string, number>,
): Float64Array {
  const out = new Float64Array(items.length);
  items.forEach((item, i) => {
    if (item.kind === "row") out[i] = measured?.get(item.key) ?? rowHeight;
    else if (item.kind === "group") out[i] = GROUP_HEIGHT;
    else out[i] = ACTION_HEIGHT;
  });
  return out;
}

export function itemIndexOfRow(items: GridItem[], rowId: string): number {
  return items.findIndex((item) => item.kind === "row" && item.key === rowId);
}

export function frozenCount(
  propertyIds: string[],
  frozenPropertyId: string | null | undefined,
  titleId: string | null,
): number {
  if (frozenPropertyId === null) return 0;
  if (frozenPropertyId) {
    const at = propertyIds.indexOf(frozenPropertyId);
    if (at >= 0) return at + 1;
  }
  return titleId && propertyIds[0] === titleId ? 1 : 0;
}
