import { columnKeysOf } from "./board-move";
import { boardGroupableTypes } from "./groups";
import { sortRows } from "./sorts";
import type { GroupResult, PropertyDTO, QueryResult, RowDTO, SortSpec } from "./types";

/**
 * A row being added is drawn before the server has it (as Notion does): the client makes its
 * id, these helpers put a stand-in where the view will show it, and the server's row takes its
 * place when the request returns. Anything they can't place with certainty returns null and
 * the caller waits for the server instead.
 */

export type Placement = {
  sorts: SortSpec[];
  properties: Map<string, PropertyDTO>;
  /** The property the view groups by, if it does. */
  groupProperty: PropertyDTO | null;
  /** Where an ungrouped, unsorted view asked for it (e.g. "add below"); the end otherwise. */
  index?: number;
  /** Put it back by its own sort index (a row placed once already, then lost to a reload). */
  bySortIndex?: boolean;
};

/** The row as the server will make it, as far as the client can tell: values, default status. */
export function draftRow(
  id: string,
  values: Record<string, unknown>,
  properties: PropertyDTO[],
  createdBy: string | null,
  now = new Date().toISOString(),
): RowDTO {
  const initial: Record<string, unknown> = { ...values };
  for (const prop of properties)
    if (!(prop.id in initial) && prop.type === "status" && prop.config?.defaultOptionId)
      initial[prop.id] = prop.config.defaultOptionId;
  return {
    id,
    title: "",
    sortIndex: Number.MAX_SAFE_INTEGER,
    createdAt: now,
    createdBy,
    lastEditedAt: now,
    lastEditedBy: createdBy,
    archived: false,
    values: initial,
  };
}

export function findRow(result: QueryResult, id: string): RowDTO | undefined {
  return (
    result.rows.find((r) => r.id === id) ??
    result.groups?.flatMap((g) => g.rows ?? []).find((r) => r.id === id)
  );
}

export function hasRow(result: QueryResult, id: string): boolean {
  return (
    result.rows.some((r) => r.id === id) ||
    !!result.groups?.some((g) => g.rows?.some((r) => r.id === id))
  );
}

/**
 * `result` with `row` added where the view puts it. `shown` is false when it lands past what is
 * loaded (the end of a paged list): it counts, but isn't drawn.
 */
export function placeNewRow(
  result: QueryResult,
  row: RowDTO,
  at: Placement,
): { result: QueryResult; shown: boolean } | null {
  if (hasRow(result, row.id)) return { result, shown: true };
  if (!result.groups) {
    const placed = insertInto(result.rows, row, at, !!result.nextCursor);
    if (!placed) return { result: { ...result, total: result.total + 1 }, shown: false };
    return { result: { ...result, rows: placed, total: result.total + 1 }, shown: true };
  }

  const property = at.groupProperty;
  if (!property || !boardGroupableTypes.includes(property.type)) return null;
  const keys = columnKeysOf(property, row.values[property.id]);
  if (keys.length !== 1) return null;
  const target = result.groups.find((g) => g.key === keys[0]);
  // A hidden group, one the server hasn't drawn yet, or sub-groups: leave it to the server.
  if (!target || target.subGroups?.length || !target.rows) return null;
  const placed = insertInto(target.rows, row, { ...at, index: undefined }, !!target.nextCursor);
  const groups: GroupResult[] = result.groups.map((g) =>
    g === target ? { ...g, rows: placed ?? g.rows, count: g.count + 1 } : g,
  );
  return {
    result: {
      ...result,
      groups,
      rows: groups.flatMap((g) => g.rows ?? []),
      total: result.total + 1,
    },
    shown: !!placed,
  };
}

function insertInto(rows: RowDTO[], row: RowDTO, at: Placement, more: boolean): RowDTO[] | null {
  if (at.sorts.length || (at.bySortIndex && at.index === undefined)) {
    const ordered = sortRows([...rows, row], at.sorts, at.properties);
    const index = ordered.findIndex((r) => r.id === row.id);
    return index === ordered.length - 1 && more ? null : ordered;
  }
  if (at.index === undefined) {
    if (more) return null;
    const last = rows[rows.length - 1];
    return [...rows, { ...row, sortIndex: last ? last.sortIndex + 1 : 0 }];
  }
  const index = Math.max(0, Math.min(at.index, rows.length));
  const before = rows[index - 1]?.sortIndex;
  const after = rows[index]?.sortIndex;
  const sortIndex =
    before !== undefined && after !== undefined
      ? (before + after) / 2
      : before !== undefined
        ? before + 1
        : after !== undefined
          ? after - 1
          : 0;
  const next = [...rows];
  next.splice(index, 0, { ...row, sortIndex });
  return next;
}

/** `result` without the stand-in for a row the server refused to make. */
export function removeNewRow(result: QueryResult, id: string): QueryResult {
  if (!hasRow(result, id)) return result;
  const groups = result.groups?.map((g) =>
    g.rows?.some((r) => r.id === id)
      ? { ...g, rows: g.rows.filter((r) => r.id !== id), count: Math.max(0, g.count - 1) }
      : g,
  );
  return {
    ...result,
    groups,
    rows: result.rows.filter((r) => r.id !== id),
    total: Math.max(0, result.total - 1),
  };
}

/**
 * The server's row in place of the stand-in. A value someone typed into the stand-in while it
 * was being made (its title, usually) is still on its way to the server, so it stays.
 */
export function settleNewRow(result: QueryResult, draft: RowDTO, server: RowDTO): QueryResult {
  const swap = (row: RowDTO): RowDTO => {
    if (row.id !== server.id) return row;
    const values = { ...server.values };
    for (const [key, value] of Object.entries(row.values))
      if (value !== draft.values[key]) values[key] = value;
    return { ...server, values };
  };
  return {
    ...result,
    rows: result.rows.map(swap),
    groups: result.groups?.map((g) => (g.rows ? { ...g, rows: g.rows.map(swap) } : g)),
  };
}
