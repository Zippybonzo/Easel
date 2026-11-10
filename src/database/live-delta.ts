import type { RoomDelta } from "@/collab/room";
import { aggregateRows } from "./aggregate";
import { evaluateFilter, filterReferencedProperties } from "./filters";
import { sortRows } from "./sorts";
import type {
  AggregationId,
  FilterGroup,
  GroupResult,
  PropertyDTO,
  QueryResult,
  RowDTO,
  SortSpec,
} from "./types";

/**
 * Applies a server-published delta to the rows a view already has loaded, in place and with no
 * request: upserts patch the row (or place a new one with the view's own filter and sort),
 * deletes remove, reorders move. Anything it cannot place with certainty (grouped views,
 * searches, aggregations, a schema change) asks for one quiet reload instead.
 */

export type LiveContext = {
  properties: Map<string, PropertyDTO>;
  filter: FilterGroup | null;
  sorts: SortSpec[];
  groupPropertyId: string | null;
  search: string;
  /** Cells the local user is changing right now, as `${rowId}:${propertyId}`; never overwritten. */
  protectedCells: ReadonlySet<string>;
  /** The view's footer aggregations (property id to function), kept honest locally when every row is loaded. */
  aggregates: Record<string, AggregationId> | null;
  userId: string | null;
  timezone?: string;
};

export type LiveChange = { rowId: string; fieldIds: string[]; isNew?: boolean };
export type LiveOutcome = { result: QueryResult; changes: LiveChange[]; reload: boolean };

const sameValue = (a: unknown, b: unknown) => {
  if (a === b) return true;
  try {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  } catch {
    return false;
  }
};

function mapLists(
  result: QueryResult,
  fn: (rows: RowDTO[]) => RowDTO[],
  groupFn: (group: GroupResult) => GroupResult = (g) => (g.rows ? { ...g, rows: fn(g.rows) } : g),
): QueryResult {
  return {
    ...result,
    rows: fn(result.rows),
    groups: result.groups?.map(groupFn),
  };
}

function findRow(result: QueryResult, id: string): RowDTO | undefined {
  const direct = result.rows.find((r) => r.id === id);
  if (direct) return direct;
  for (const g of result.groups ?? []) {
    const hit = g.rows?.find((r) => r.id === id);
    if (hit) return hit;
  }
  return undefined;
}

export function applyDelta(result: QueryResult, delta: RoomDelta, ctx: LiveContext): LiveOutcome {
  const outcome = applyToRows(result, delta, ctx);
  if (outcome.result === result || outcome.reload || !ctx.aggregates) return outcome;
  const specs = Object.entries(ctx.aggregates).filter(([, agg]) => agg && agg !== "none");
  if (!specs.length) return outcome;
  // Every matching row is loaded: recompute the footer here. Otherwise it needs the server.
  const complete = !outcome.result.nextCursor && !outcome.result.groups;
  const computable = specs.every(([id]) => {
    const type = ctx.properties.get(id)?.type;
    return !!type && type !== "relation" && type !== "rollup";
  });
  if (!complete || !computable) return { ...outcome, reload: true };
  const aggregations = { ...(outcome.result.aggregations ?? {}) };
  for (const [id, agg] of specs) {
    const prop = ctx.properties.get(id);
    if (prop) aggregations[id] = aggregateRows(outcome.result.rows, prop, agg);
  }
  return { ...outcome, result: { ...outcome.result, aggregations } };
}

function applyToRows(result: QueryResult, delta: RoomDelta, ctx: LiveContext): LiveOutcome {
  const noop: LiveOutcome = { result, changes: [], reload: false };
  if (delta.kind === "schema" || delta.kind === "views" || delta.kind === "resync")
    return { ...noop, reload: true };

  if (delta.kind === "delete") {
    const ids = new Set(delta.ids ?? []);
    let removed = 0;
    for (const id of ids) if (findRow(result, id)) removed++;
    if (!removed) return noop;
    const next = mapLists(
      result,
      (rows) => rows.filter((r) => !ids.has(r.id)),
      (g) => {
        const gone = g.rows?.filter((r) => ids.has(r.id)).length ?? 0;
        return gone
          ? {
              ...g,
              rows: g.rows!.filter((r) => !ids.has(r.id)),
              count: Math.max(0, g.count - gone),
            }
          : g;
      },
    );
    return {
      result: { ...next, total: Math.max(0, result.total - removed) },
      changes: [],
      reload: false,
    };
  }

  if (delta.kind === "reorder") {
    const order = new Map((delta.records ?? []).map((r) => [r.id, Number(r.sortIndex)]));
    if (![...order.values()].some(Number.isFinite)) return noop;
    const patch = (rows: RowDTO[]) =>
      rows.map((r) =>
        order.has(r.id) && Number.isFinite(order.get(r.id))
          ? { ...r, sortIndex: order.get(r.id)! }
          : r,
      );
    const resort = (rows: RowDTO[]) =>
      ctx.sorts.length ? patch(rows) : sortRows(patch(rows), [], ctx.properties);
    const touched = [...order.keys()].some((id) => findRow(result, id));
    if (!touched) return noop;
    return { result: mapLists(result, resort), changes: [], reload: false };
  }

  // upsert
  let current = result;
  const changes: LiveChange[] = [];
  let reload = false;
  const env = {
    properties: ctx.properties,
    now: new Date(),
    userId: ctx.userId,
    timezone: ctx.timezone,
  };
  const filterProps = new Set(filterReferencedProperties(ctx.filter));

  for (const rec of delta.records ?? []) {
    const existing = findRow(current, rec.id);
    const incoming = rec.values ?? {};
    if (existing) {
      const nextValues = { ...existing.values };
      const fieldIds: string[] = [];
      for (const [propertyId, value] of Object.entries(incoming)) {
        if (ctx.protectedCells.has(`${rec.id}:${propertyId}`)) continue;
        if (sameValue(existing.values[propertyId], value)) continue;
        nextValues[propertyId] = value;
        fieldIds.push(propertyId);
      }
      const meta: Partial<RowDTO> = {};
      for (const key of ["title", "icon", "lastEditedAt", "lastEditedBy"] as const)
        if (key in rec && !sameValue(existing[key], rec[key])) {
          (meta as Record<string, unknown>)[key] = rec[key];
          if (key === "title" || key === "icon") fieldIds.push(`@${key}`);
        }
      if (!fieldIds.length && !Object.keys(meta).length) continue;
      const merged: RowDTO = { ...existing, ...meta, values: nextValues };
      const stillMatches = !ctx.filter || evaluateFilter(merged, ctx.filter, env);
      const groupMoved = !!ctx.groupPropertyId && fieldIds.includes(ctx.groupPropertyId);
      const resorts = fieldIds.some((id) => ctx.sorts.some((s) => s.property === id));
      if (groupMoved) reload = true;
      if (!stillMatches) {
        current = {
          ...mapLists(current, (rows) => rows.filter((r) => r.id !== rec.id)),
          total: Math.max(0, current.total - 1),
        };
        continue;
      }
      const swap = (rows: RowDTO[]) => rows.map((r) => (r.id === rec.id ? merged : r));
      current = mapLists(current, (rows) => {
        const patched = swap(rows);
        return resorts ? sortRows(patched, ctx.sorts, ctx.properties) : patched;
      });
      if (fieldIds.length) changes.push({ rowId: rec.id, fieldIds });
      continue;
    }

    if (!rec.full) {
      // Not loaded here. It matters only if it may have just started to match the filter.
      if (Object.keys(incoming).some((id) => filterProps.has(id))) reload = true;
      continue;
    }
    if (ctx.search || ctx.groupPropertyId || current.groups) {
      reload = true;
      continue;
    }
    const row = stripFlag(rec) as RowDTO;
    if (ctx.filter && !evaluateFilter(row, ctx.filter, env)) continue;
    const ordered = sortRows([...current.rows, row], ctx.sorts, ctx.properties);
    const at = ordered.findIndex((r) => r.id === row.id);
    if (at === ordered.length - 1 && current.nextCursor) {
      current = { ...current, total: current.total + 1 };
    } else {
      current = { ...current, rows: ordered, total: current.total + 1 };
      changes.push({ rowId: row.id, fieldIds: Object.keys(row.values), isNew: true });
    }
  }
  return { result: current, changes, reload };
}

function stripFlag(rec: { [k: string]: unknown }): Record<string, unknown> {
  const { full: _full, ...row } = rec;
  return row;
}

/**
 * Collapses a burst of reload requests into one: used so ten deltas that each need a quiet
 * reload cost a single query.
 */
export function createCoalescer(
  run: () => void,
  delayMs: number,
  timers = {
    set: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clear: (h: ReturnType<typeof setTimeout>) => clearTimeout(h),
  },
) {
  let handle: ReturnType<typeof setTimeout> | null = null;
  return {
    request() {
      if (handle) return;
      handle = timers.set(() => {
        handle = null;
        run();
      }, delayMs);
    },
    cancel() {
      if (handle) timers.clear(handle);
      handle = null;
    },
    get pending() {
      return handle !== null;
    },
  };
}
