import { aggregateRows } from "@/database/aggregate";
import { propertyType } from "@/database/properties/registry";
import type { SerialisedValue } from "@/database/properties/registry.types";
import type { AggregationId, PropertyDTO, RowDTO } from "@/database/types";
import { nowIso } from "@/lib/time";
import { eq, inArray } from "drizzle-orm";
import { changedRecord, publishRowsLazily } from "../../collab/database";
import { type CompiledFormula, type FValue, compileFormula, runFormula } from "../../formulas";
import { formulaTypeFor, propTypeMap, toFormulaValue } from "../../formulas/bridge";
import { enqueue, enqueueMany } from "../../queue/producer";
import type { Job } from "../../queue/types";
import { all, db } from "../client";
import { chunked, placeholders } from "../in-list";
import { databases, properties, propertyValues } from "../schema";
import { loadProperties, propertyMap } from "./database";
import { inSameWorkspace, lookupContext } from "./lookup";
import { loadRowsWithProps, loadValues } from "./rows";

export async function rebuildDependencyGraph(databaseId: string): Promise<void> {
  const props = await loadProperties(databaseId);
  const typeMap = propTypeMap(props);
  const byName = new Map(props.map((p) => [p.name, p]));
  const graph: Record<string, string[]> = {};
  let timeDependent = false;

  const addEdge = (fromId: string, toId: string) => {
    graph[fromId] = [...new Set([...(graph[fromId] ?? []), toId])];
  };

  for (const prop of props) {
    if (prop.type === "formula") {
      const compiled = compileFormula(prop.config?.expression ?? "", typeMap);
      if (compiled.ok) {
        if (compiled.compiled.timeDependent) timeDependent = true;
        for (const depName of compiled.compiled.dependencies) {
          const dep = byName.get(depName);
          if (dep) addEdge(dep.id, prop.id);
        }
      }
    }
    if (prop.type === "rollup") {
      if (prop.config?.relationPropertyId) addEdge(prop.config.relationPropertyId, prop.id);
    }
  }

  await db()
    .update(databases)
    .set({ depGraphJson: graph, timeDependent: timeDependent ? 1 : 0, updatedAt: nowIso() })
    .where(eq(databases.pageId, databaseId));
}

export function dependentsOf(graph: Record<string, string[]>, propertyIds: string[]): string[] {
  const seen = new Set<string>();
  const queue = [...propertyIds];
  while (queue.length) {
    const current = queue.shift()!;
    for (const next of graph[current] ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return [...seen];
}

function orderComputed(props: PropertyDTO[], graph: Record<string, string[]>): PropertyDTO[] {
  const computed = props.filter((p) => ["formula", "rollup"].includes(p.type));
  const ids = new Set(computed.map((p) => p.id));
  const indegree = new Map<string, number>(computed.map((p) => [p.id, 0]));
  for (const [from, tos] of Object.entries(graph))
    for (const to of tos)
      if (ids.has(to)) indegree.set(to, (indegree.get(to) ?? 0) + (ids.has(from) ? 1 : 0));
  const queue = computed.filter((p) => (indegree.get(p.id) ?? 0) === 0).map((p) => p.id);
  const out: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    out.push(id);
    for (const to of graph[id] ?? []) {
      if (!ids.has(to)) continue;
      const next = (indegree.get(to) ?? 0) - 1;
      indegree.set(to, next);
      if (next === 0) queue.push(to);
    }
  }
  for (const p of computed) if (!out.includes(p.id)) out.push(p.id);
  const byId = new Map(computed.map((p) => [p.id, p]));
  return out.map((id) => byId.get(id)!).filter(Boolean);
}

export type RecomputeJob = { databaseId: string; pageIds: string[]; propertyIds?: string[] };

/** A database's schema the caller already has, so recomputing its rows doesn't read it again. */
export type LoadedSchema = {
  databaseId: string;
  props: PropertyDTO[];
  depGraph: Record<string, string[]>;
};

/** A change to this many rows or fewer has its formulas and rollups worked out at once. */
export const INLINE_RECOMPUTE_ROWS = 25;

/**
 * Brings formulas and rollups up to date in the request that changed what they read, so its
 * response already carries them and nobody waits on the queue's batch window: the rows' own
 * formulas and rollups first, then rollups in other databases that read these rows, when
 * only a few rows do. Bigger changes (and anything that fails here) go through the queue.
 */
export async function recomputeNow(
  jobs: RecomputeJob[],
  options: { inline?: boolean; loaded?: LoadedSchema } = {},
): Promise<void> {
  const queued: Job[] = [];
  for (const job of jobs) {
    if (!job.pageIds.length) continue;
    const queue: Job = { type: "recompute", ...job };
    if (!options.inline || job.pageIds.length > INLINE_RECOMPUTE_ROWS) {
      queued.push(queue);
      continue;
    }
    try {
      await recomputeRows(job.databaseId, job.pageIds, {
        propertyIds: job.propertyIds,
        inline: true,
        loaded: options.loaded?.databaseId === job.databaseId ? options.loaded : undefined,
      });
    } catch (e) {
      console.error("recompute failed; queued instead", e);
      queued.push(queue);
    }
  }
  await enqueueMany(queued);
}

export async function recomputeRows(
  databaseId: string,
  pageIds: string[],
  options: {
    propertyIds?: string[];
    depth?: number;
    inline?: boolean;
    loaded?: LoadedSchema;
  } = {},
): Promise<number> {
  if (!pageIds.length) return 0;
  const depth = options.depth ?? 0;
  if (depth > 3) return 0;
  // Own values first, so a rollup elsewhere that reads one of this row's formulas reads the
  // new result; and whatever was recomputed here counts as changed for those rollups too.
  const loaded = options.loaded?.databaseId === databaseId ? options.loaded : undefined;
  const { computed, touched } = await computeRows(databaseId, pageIds, options.propertyIds, loaded);
  const changed = options.propertyIds && [...options.propertyIds, ...touched];
  await propagateToRollups(databaseId, pageIds, changed, depth, options.inline);
  return computed;
}

async function computeRows(
  databaseId: string,
  pageIds: string[],
  propertyIds: string[] | undefined,
  loaded?: LoadedSchema,
): Promise<{ computed: number; touched: string[] }> {
  const none = { computed: 0, touched: [] };
  const [props, graph] = loaded
    ? [loaded.props, loaded.depGraph]
    : await Promise.all([
        loadProperties(databaseId),
        db()
          .query.databases.findFirst({ where: eq(databases.pageId, databaseId) })
          .then((row) => row?.depGraphJson ?? {}),
      ]);
  const typeMap = propTypeMap(props);
  const ordered = orderComputed(props, graph);
  if (!ordered.length) return none;

  const targetIds = propertyIds?.length ? new Set(dependentsOf(graph, propertyIds)) : null;
  const toCompute = targetIds ? ordered.filter((p) => targetIds.has(p.id)) : ordered;
  if (!toCompute.length) return none;

  const now = new Date();
  const propMap = new Map(props.map((p) => [p.id, p]));
  const [rows, stored] = await Promise.all([
    loadRowsWithProps(pageIds, databaseId, propMap),
    storedValues(
      pageIds,
      toCompute.map((p) => p.id),
    ),
  ]);
  const valuesByPage = new Map(rows.map((r) => [r.id, { ...r.values }]));
  const lookup = await lookupContext(new Map([...valuesByPage].map(([k, v]) => [k, v])), propMap);

  const nameOwner = new Map(props.map((p) => [p.name, p.id]));
  const formulaInputs = new Map<string, Map<string, FValue>>();
  const inputsFor = (rowId: string, values: Record<string, unknown>) => {
    let inputs = formulaInputs.get(rowId);
    if (!inputs) {
      inputs = new Map<string, FValue>();
      for (const p of props) inputs.set(p.name, toFormulaValue(p, values[p.id], lookup));
      formulaInputs.set(rowId, inputs);
    }
    return inputs;
  };

  const rollups = rollupContext();
  const stmts: any[] = [];
  const changed = new Map<string, Set<string>>();
  const updatedAt = nowIso();
  let computed = 0;

  for (const prop of toCompute) {
    let compiled: CompiledFormula | null = null;
    if (prop.type === "formula") {
      const c = compileFormula(prop.config?.expression ?? "", typeMap);
      compiled = c.ok ? c.compiled : null;
    }
    const rolledUp =
      prop.type === "rollup" ? await computeRollups(prop, rows, valuesByPage, rollups) : null;
    const core = propertyType(prop.type);
    const ownsName = nameOwner.get(prop.name) === prop.id;

    for (const row of rows) {
      const values = valuesByPage.get(row.id)!;
      let result: unknown = null;

      if (compiled) {
        const run = runFormula(compiled, { props: inputsFor(row.id, values), pageId: row.id, now });
        result = run.ok ? normaliseFormulaResult(run.value) : null;
      }

      if (rolledUp) result = rolledUp.get(row.id);

      values[prop.id] = result;
      if (ownsName) formulaInputs.get(row.id)?.set(prop.name, toFormulaValue(prop, result, lookup));
      computed++;
      const s = core.serialise(result as any, prop.config, lookup);
      if (unchanged(stored.get(`${row.id}:${prop.id}`), s)) continue;
      (changed.get(row.id) ?? changed.set(row.id, new Set()).get(row.id)!).add(prop.id);
      stmts.push(
        db()
          .insert(propertyValues)
          .values({
            pageId: row.id,
            propertyId: prop.id,
            valueJson: s.json,
            valueText: s.text,
            valueNumber: s.number,
            valueDate: s.date,
            valueDateEnd: s.dateEnd,
            updatedAt,
          })
          .onConflictDoUpdate({
            target: [propertyValues.pageId, propertyValues.propertyId],
            set: {
              valueJson: s.json,
              valueText: s.text,
              valueNumber: s.number,
              valueDate: s.date,
              valueDateEnd: s.dateEnd,
              updatedAt,
            },
          }),
      );
    }
  }

  for (let i = 0; i < stmts.length; i += 50)
    await db().batch(stmts.slice(i, i + 50) as [any, ...any[]]);

  // Computed values arrive after the write that caused them; peers get them as later upserts.
  if (changed.size)
    publishRowsLazily(null, databaseId, async () => {
      const fresh = await loadRowsWithProps([...changed.keys()], databaseId, propMap);
      return fresh.map((row) => changedRecord(row, [...(changed.get(row.id) ?? [])]));
    });

  return { computed, touched: toCompute.map((p) => p.id) };
}

export async function propagateToRollups(
  databaseId: string,
  pageIds: string[],
  changedPropertyIds: string[] | undefined,
  depth: number,
  inline = false,
): Promise<void> {
  const rollups = await all<{
    database_id: string;
    relation_id: string;
    target_property_id: string | null;
  }>(
    `SELECT rp.database_id AS database_id, rel.id AS relation_id,
            json_extract(rp.config_json, '$.targetPropertyId') AS target_property_id
     FROM properties rp
     JOIN properties rel ON rel.id = json_extract(rp.config_json, '$.relationPropertyId')
     WHERE rp.type = 'rollup' AND rp.deleted_at IS NULL AND rel.deleted_at IS NULL
       AND rel.type = 'relation'
       AND json_extract(rel.config_json, '$.targetDatabaseId') = ?`,
    [databaseId],
  );
  const relevant = rollups.filter(
    (r) =>
      !changedPropertyIds?.length ||
      (!!r.target_property_id && changedPropertyIds.includes(r.target_property_id)),
  );
  if (!relevant.length) return;
  const byRelation = new Map<string, string>();
  for (const r of relevant) byRelation.set(r.relation_id, r.database_id);

  const jobs: Job[] = [];
  const slices = chunked(pageIds, 88);
  const linkedByRelation = await Promise.all(
    [...byRelation.keys()].map((relationId) =>
      Promise.all(
        slices.map((slice) =>
          all<{ from_page_id: string }>(
            `SELECT DISTINCT from_page_id FROM relations WHERE from_property_id = ? AND to_page_id IN (${placeholders(slice)})`,
            [relationId, ...slice],
          ),
        ),
      ),
    ),
  );
  let relationIndex = 0;
  for (const [relationId, targetDatabase] of byRelation) {
    const owners = new Set<string>();
    for (const linked of linkedByRelation[relationIndex++]!)
      for (const l of linked) owners.add(l.from_page_id);
    const ids = [...owners];
    for (let i = 0; i < ids.length; i += 100)
      jobs.push({
        type: "recompute",
        databaseId: targetDatabase,
        pageIds: ids.slice(i, i + 100),
        propertyIds: [relationId],
        depth: depth + 1,
      });
  }
  // A few rows elsewhere follow in this request; one level only, so a write stays quick.
  const rows = jobs.reduce((n, job) => n + (job.type === "recompute" ? job.pageIds.length : 0), 0);
  if (inline && depth === 0 && rows <= INLINE_RECOMPUTE_ROWS) {
    for (const job of jobs)
      if (job.type === "recompute")
        await recomputeRows(job.databaseId, job.pageIds, {
          propertyIds: job.propertyIds,
          depth: job.depth,
        }).catch((e) => {
          console.error("recompute failed; queued instead", e);
          return enqueue(job);
        });
    return;
  }
  await enqueueMany(jobs);
}

function normaliseFormulaResult(value: FValue): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((v) => normaliseFormulaResult(v));
  if (value && typeof value === "object" && "__kind" in value) {
    const v = value as any;
    if (v.__kind === "styled") return v.text;
    if (v.__kind === "user") return v.name;
    if (v.__kind === "page") return v.title;
  }
  return value;
}

type StoredValue = {
  value_json: string | null;
  value_text: string | null;
  value_number: number | null;
  value_date: string | null;
  value_date_end: string | null;
};

async function storedValues(
  pageIds: string[],
  propertyIds: string[],
): Promise<Map<string, StoredValue>> {
  const out = new Map<string, StoredValue>();
  const results = await Promise.all(
    chunked(propertyIds, 30).flatMap((propSlice) =>
      chunked(pageIds, 90 - propSlice.length).map((pageSlice) =>
        all<StoredValue & { page_id: string; property_id: string }>(
          `SELECT page_id, property_id, value_json, value_text, value_number, value_date, value_date_end
           FROM property_values WHERE property_id IN (${placeholders(propSlice)}) AND page_id IN (${placeholders(pageSlice)})`,
          [...propSlice, ...pageSlice],
        ),
      ),
    ),
  );
  for (const rows of results)
    for (const row of rows) out.set(`${row.page_id}:${row.property_id}`, row);
  return out;
}

const unchanged = (stored: StoredValue | undefined, s: SerialisedValue): boolean =>
  !!stored &&
  stored.value_json === (s.json === null ? null : JSON.stringify(s.json)) &&
  stored.value_text === s.text &&
  stored.value_number === s.number &&
  stored.value_date === s.date &&
  stored.value_date_end === s.dateEnd;

function rowsInLoadOrder(related: string[], byId: Map<string, RowDTO>): RowDTO[] {
  return chunked([...new Set(related)], 89).flatMap((slice) =>
    slice
      .filter((id) => byId.has(id))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((id) => byId.get(id)!),
  );
}

type RollupContext = {
  results: Map<string, unknown>;
  relations: Map<string, Promise<typeof properties.$inferSelect | undefined>>;
  targetProps: Map<string, Promise<Map<string, PropertyDTO>>>;
  targetRows: Map<string, { rows: Map<string, RowDTO>; tried: Set<string> }>;
};

const rollupContext = (): RollupContext => ({
  results: new Map(),
  relations: new Map(),
  targetProps: new Map(),
  targetRows: new Map(),
});

function once<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  let pending = cache.get(key);
  if (!pending) {
    pending = load();
    cache.set(key, pending);
  }
  return pending;
}

async function computeRollups(
  prop: PropertyDTO,
  rows: RowDTO[],
  valuesByPage: Map<string, Record<string, unknown>>,
  ctx: RollupContext,
): Promise<Map<string, unknown>> {
  const cache = ctx.results;
  const out = new Map<string, unknown>();
  const relationPropId = prop.config?.relationPropertyId as string | undefined;
  const targetPropId = prop.config?.targetPropertyId as string | undefined;
  const fn = (prop.config?.function ?? "count_all") as string;
  if (!relationPropId) {
    for (const row of rows) out.set(row.id, null);
    return out;
  }
  const relatedOf = new Map(
    rows.map((row) => [
      row.id,
      (valuesByPage.get(row.id)![relationPropId] as string[]) ?? ([] as string[]),
    ]),
  );
  const pending = rows.filter((row) => relatedOf.get(row.id)!.length);
  for (const row of rows)
    if (!relatedOf.get(row.id)!.length) out.set(row.id, fn.startsWith("count") ? 0 : null);
  if (!pending.length) return out;
  const settle = (value: (related: string[]) => unknown) => {
    for (const row of pending) out.set(row.id, value(relatedOf.get(row.id)!));
    return out;
  };

  const relatedProp = await once(ctx.relations, relationPropId, async () =>
    db().query.properties.findFirst({ where: eq(properties.id, relationPropId) }),
  );
  if (relatedProp && relatedProp.databaseId !== prop.databaseId) return settle(() => null);
  const targetDatabaseId = (relatedProp?.configJson as any)?.targetDatabaseId as string | undefined;
  if (!targetDatabaseId || !targetPropId) {
    // Count only rows still live: trashed ones stay linked so a restore brings them back.
    const live = new Set<string>();
    const ids = [...new Set(pending.flatMap((row) => relatedOf.get(row.id)!))];
    for (const slice of chunked(ids, 88))
      for (const r of await all<{ id: string }>(
        `SELECT id FROM pages WHERE archived = 0 AND id IN (${placeholders(slice)})`,
        slice,
      ))
        live.add(r.id);
    return settle((related) => related.filter((id) => live.has(id)).length);
  }
  if (!(await inSameWorkspace(prop.databaseId, targetDatabaseId))) return settle(() => null);

  const keyOf = (related: string[]) =>
    `${targetDatabaseId}:${related.join(",")}:${targetPropId}:${fn}`;
  const uncached = pending.filter((row) => !cache.has(keyOf(relatedOf.get(row.id)!)));
  if (!uncached.length) return settle((related) => cache.get(keyOf(related)));

  const targetProps = await once(ctx.targetProps, targetDatabaseId, () =>
    propertyMap(targetDatabaseId),
  );
  const targetProp = targetProps.get(targetPropId);
  if (!targetProp)
    return settle((related) => (cache.has(keyOf(related)) ? cache.get(keyOf(related)) : null));
  const loaded = ctx.targetRows.get(targetDatabaseId) ?? {
    rows: new Map<string, RowDTO>(),
    tried: new Set<string>(),
  };
  ctx.targetRows.set(targetDatabaseId, loaded);
  const missing = [...new Set(uncached.flatMap((row) => relatedOf.get(row.id)!))].filter(
    (id) => !loaded.tried.has(id),
  );
  if (missing.length) {
    for (const id of missing) loaded.tried.add(id);
    for (const row of await loadRowsWithProps(missing, targetDatabaseId, targetProps))
      loaded.rows.set(row.id, row);
  }
  const byId = loaded.rows;

  const normalisedFn = fn === "count_unique" ? "count_unique_values" : fn;
  const core = propertyType(targetProp.type);
  return settle((related) => {
    const cacheKey = keyOf(related);
    if (cache.has(cacheKey)) return cache.get(cacheKey);
    const targetRows = rowsInLoadOrder(related, byId).filter((r) => !r.archived);
    const result =
      normalisedFn === "show_original"
        ? targetRows.map((r) =>
            core.toText(r.values[targetPropId] as any, targetProp.config, {
              options: targetProp.options,
            }),
          )
        : aggregateRows(targetRows, targetProp, normalisedFn as AggregationId, {
            options: targetProp.options,
          });
    cache.set(cacheKey, result);
    return result;
  });
}

export async function recomputeDatabase(databaseId: string): Promise<number> {
  const ids = await all<{ id: string }>(
    "SELECT id FROM pages WHERE database_id = ? AND archived = 0",
    [databaseId],
  );
  let n = 0;
  for (let i = 0; i < ids.length; i += 100)
    n += await recomputeRows(
      databaseId,
      ids.slice(i, i + 100).map((r) => r.id),
    );
  return n;
}

export async function timeDependentDatabases(): Promise<string[]> {
  // Driven from databases: the unary + stops SQLite starting from every live page.
  const rows = await all<{ page_id: string }>(
    `SELECT d.page_id FROM databases d
     JOIN pages p ON p.id = d.page_id AND +p.archived = 0
     JOIN workspace w ON w.id = p.workspace_id AND w.status = 'active'
     WHERE d.time_dependent = 1`,
  );
  return rows.map((r) => r.page_id);
}

export { inArray, loadValues, formulaTypeFor, propTypeMap, toFormulaValue };
