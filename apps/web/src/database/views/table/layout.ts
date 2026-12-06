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
  | { kind: "subnew"; key: string; section: string; parentId: string; depth: number }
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
  /** "New sub-item" rows, by the id of the row each follows. */
  subNew?: ReadonlyMap<string, readonly { parentId: string; depth: number }[]>;
}): GridItem[] {
  const items: GridItem[] = [];
  const pushRows = (section: GridSection) => {
    section.rows.forEach((row, index) => {
      items.push({ kind: "row", key: row.id, row, section: section.key, index });
      for (const next of input.subNew?.get(row.id) ?? [])
        items.push({
          kind: "subnew",
          key: `subnew:${next.parentId}`,
          section: section.key,
          parentId: next.parentId,
          depth: next.depth,
        });
    });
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

/** The most of the table's visible width that frozen columns may cover. */
export const FROZEN_SHARE = 0.5;

/**
 * Frozen columns only help while there is room to scroll the others past them. On a phone a
 * 280px title would cover the whole table, so columns stop being frozen, from the right, once
 * they would take more than `FROZEN_SHARE` of the visible width. `viewport` is null until it
 * has been measured.
 */
export function fitFrozen(
  widths: readonly number[],
  frozen: number,
  gutter: number,
  viewport: number | null,
): number {
  let count = Math.min(frozen, widths.length);
  if (!viewport || count <= 0) return count;
  let width = gutter;
  for (let i = 0; i < count; i++) width += widths[i]!;
  while (count > 0 && width > viewport * FROZEN_SHARE) {
    count--;
    width -= widths[count]!;
  }
  return count;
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
