import { between } from "@/lib/sort-index";
import { boardGroupableTypes } from "./groups";
import type { GroupResult, PropertyDTO, QueryResult, RowDTO } from "./types";

export const COLUMN_PREFIX = "column:";

export type CardDrop = {
  rowId: string;
  fromKey: string;
  toKey: string;
  overId: string | null;
  below: boolean;
};

export type BoardMove = {
  rowId: string;
  fromKey: string;
  toKey: string;
  index: number;
  values: Record<string, unknown> | null;
  keys: string[] | null;
  beforeId: string | null;
  afterId: string | null;
  sortIndex: number;
  reorder: boolean;
};

export type VerticalRect = { top: number; height: number };

export function dropValue(
  property: PropertyDTO,
  current: unknown,
  fromKey: string | null,
  toKey: string,
): unknown {
  if (property.type === "multi_select" || property.type === "person") {
    const kept = ((current as string[]) ?? []).filter((k) => k !== fromKey && k !== toKey);
    return toKey ? [...kept, toKey] : kept;
  }
  if (property.type === "checkbox") return toKey === "true";
  return toKey || null;
}

export function columnKeysOf(property: PropertyDTO, value: unknown): string[] {
  if (property.type === "multi_select" || property.type === "person") {
    const list = (value as string[] | null) ?? [];
    return list.length ? list : [""];
  }
  if (property.type === "checkbox") return [value ? "true" : "false"];
  return [(value as string | null) ?? ""];
}

export const droppedBelow = (
  dragged: VerticalRect | null | undefined,
  over: VerticalRect | null | undefined,
): boolean => !!dragged && !!over && dragged.top + dragged.height / 2 > over.top + over.height / 2;

export function planBoardMove(
  groups: GroupResult[],
  property: PropertyDTO,
  drop: CardDrop,
  options: { sorted: boolean },
): BoardMove | null {
  const from = groups.find((g) => g.key === drop.fromKey);
  const to = groups.find((g) => g.key === drop.toKey);
  const row = from?.rows?.find((r) => r.id === drop.rowId);
  if (!from || !to || !row) return null;
  const crossing = drop.fromKey !== drop.toKey;
  if (crossing && !boardGroupableTypes.includes(property.type)) return null;
  if (!crossing && (options.sorted || drop.overId === drop.rowId)) return null;

  const column = to.rows ?? [];
  const rest = column.filter((r) => r.id !== drop.rowId);
  let index = rest.length;
  if (drop.overId !== null && drop.overId !== drop.rowId) {
    const overRest = rest.findIndex((r) => r.id === drop.overId);
    if (overRest >= 0)
      index = crossing
        ? overRest + (drop.below ? 1 : 0)
        : column.findIndex((r) => r.id === drop.overId);
  }
  if (!crossing && index === column.findIndex((r) => r.id === drop.rowId)) return null;

  const previous = rest[index - 1];
  const next = rest[index];
  const reorder = !options.sorted && rest.length > 0;
  const values = crossing
    ? { [property.id]: dropValue(property, row.values[property.id], drop.fromKey, drop.toKey) }
    : null;
  return {
    rowId: drop.rowId,
    fromKey: drop.fromKey,
    toKey: drop.toKey,
    index,
    values,
    keys: values ? columnKeysOf(property, values[property.id]) : null,
    beforeId: next?.id ?? null,
    afterId: previous?.id ?? null,
    sortIndex: reorder
      ? between(previous?.sortIndex ?? null, next?.sortIndex ?? null)
      : row.sortIndex,
    reorder,
  };
}

export function applyBoardMove(
  result: QueryResult,
  move: BoardMove,
  settle?: (rows: RowDTO[]) => RowDTO[],
): QueryResult {
  if (!result.groups) return result;
  const source =
    result.groups.find((g) => g.key === move.fromKey)?.rows?.find((r) => r.id === move.rowId) ??
    result.rows.find((r) => r.id === move.rowId);
  if (!source) return result;
  const moved: RowDTO = {
    ...source,
    values: move.values ? { ...source.values, ...move.values } : source.values,
    sortIndex: move.sortIndex,
  };
  const lands = !move.keys || move.keys.includes(move.toKey);
  const groups = result.groups.map((group) => {
    const rows = group.rows ?? [];
    const present = rows.some((r) => r.id === move.rowId);
    if (group.key === move.toKey && lands) {
      const rest = rows.filter((r) => r.id !== move.rowId);
      const at = Math.max(0, Math.min(move.index, rest.length));
      const placed = [...rest.slice(0, at), moved, ...rest.slice(at)];
      return {
        ...group,
        rows: settle ? settle(placed) : placed,
        count: group.count + (present ? 0 : 1),
      };
    }
    if (!present) return group;
    if (move.keys && !move.keys.includes(group.key))
      return {
        ...group,
        rows: rows.filter((r) => r.id !== move.rowId),
        count: Math.max(0, group.count - 1),
      };
    return {
      ...group,
      rows: rows.map((r) => (r.id === move.rowId ? { ...r, values: moved.values } : r)),
    };
  });
  return { ...result, groups, rows: groups.flatMap((g) => g.rows ?? []) };
}

export function undoOf(result: QueryResult, move: BoardMove): BoardMove | null {
  const owners = (result.groups ?? []).filter((g) => g.rows?.some((r) => r.id === move.rowId));
  const home = owners.find((g) => g.key === move.fromKey);
  const row = home?.rows?.find((r) => r.id === move.rowId);
  if (!home || !row) return null;
  return {
    rowId: move.rowId,
    fromKey: move.toKey,
    toKey: move.fromKey,
    index: home.rows!.indexOf(row),
    values: null,
    keys: owners.map((g) => g.key),
    beforeId: null,
    afterId: null,
    sortIndex: row.sortIndex,
    reorder: false,
  };
}
