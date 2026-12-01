import type { PropertyDTO, RowDTO } from "../../types";

export type SubItemSettings = {
  relationPropertyId: string;
  mode?: "nested" | "flat";
  filterMode?: "parents" | "all";
  toggleOnTitle?: boolean;
};

export type SubMeta = {
  depth: number;
  /** Sub-items of this row that are in the loaded rows. */
  children: number;
  expanded: boolean;
};

/** A "New sub-item" row, shown after the last row nested under an expanded parent. */
export type SubNew = { parentId: string; depth: number };

export type Nested = {
  rows: RowDTO[];
  meta: Map<string, SubMeta>;
  after: Map<string, SubNew[]>;
};

const ids = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

/** The property that holds a row's parent: the other side of the Sub-item relation. */
export const parentPropertyOf = (
  properties: readonly PropertyDTO[],
  settings: Pick<SubItemSettings, "relationPropertyId">,
): PropertyDTO | null => {
  const sub = properties.find((p) => p.id === settings.relationPropertyId);
  const mirror = sub?.config?.syncedPropertyId as string | undefined;
  return (mirror && properties.find((p) => p.id === mirror)) || null;
};

/**
 * Orders the loaded rows as a tree, parents first with their sub-items after them, and hides
 * the sub-items of collapsed parents. A sub-item whose parent is not among the rows (a filter
 * took it out) stays at the top level, unless the view only shows parents, which drops it.
 */
export function nestRows(
  rows: RowDTO[],
  settings: SubItemSettings,
  parentPropertyId: string | null,
  expanded: ReadonlySet<string>,
): Nested {
  const meta = new Map<string, SubMeta>();
  const after = new Map<string, SubNew[]>();
  if (settings.mode === "flat") return { rows, meta, after };

  const byId = new Map(rows.map((r) => [r.id, r]));
  const childrenOf = new Map<string, RowDTO[]>();
  const placed = new Set<string>();
  for (const row of rows) {
    const kids: RowDTO[] = [];
    for (const id of ids(row.values[settings.relationPropertyId])) {
      const child = byId.get(id);
      if (!child || child.id === row.id || placed.has(id)) continue;
      placed.add(id);
      kids.push(child);
    }
    // Keep the order the view sorted them in, not the order they were linked in.
    kids.sort((a, b) => rows.indexOf(a) - rows.indexOf(b));
    childrenOf.set(row.id, kids);
  }

  const orphan = (row: RowDTO) =>
    settings.filterMode === "parents" &&
    !!parentPropertyId &&
    ids(row.values[parentPropertyId]).length > 0 &&
    !placed.has(row.id);

  const out: RowDTO[] = [];
  const visited = new Set<string>();
  const walk = (row: RowDTO, depth: number): string => {
    visited.add(row.id);
    out.push(row);
    const kids = childrenOf.get(row.id) ?? [];
    const open = expanded.has(row.id);
    meta.set(row.id, { depth, children: kids.length, expanded: open });
    let last = row.id;
    if (open) {
      for (const kid of kids) if (!visited.has(kid.id)) last = walk(kid, depth + 1);
      after.set(last, [...(after.get(last) ?? []), { parentId: row.id, depth: depth + 1 }]);
    }
    return last;
  };

  for (const row of rows) if (!placed.has(row.id) && !orphan(row)) walk(row, 0);
  // Rows that only point at each other have no top level to hang from.
  for (const row of rows)
    if (!visited.has(row.id) && !placed.has(row.id) && !orphan(row)) walk(row, 0);
  for (const row of rows)
    if (!visited.has(row.id) && !orphan(row) && !hasVisibleAncestor(row, byId, childrenOf, visited))
      walk(row, 0);
  return { rows: out, meta, after };
}

function hasVisibleAncestor(
  row: RowDTO,
  byId: Map<string, RowDTO>,
  childrenOf: Map<string, RowDTO[]>,
  visited: Set<string>,
): boolean {
  for (const [parentId, kids] of childrenOf)
    if (kids.includes(row) && visited.has(parentId) && byId.has(parentId)) return true;
  return false;
}
