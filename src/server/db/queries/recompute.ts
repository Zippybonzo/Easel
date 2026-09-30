import { aggregateRows } from "@/database/aggregate";
import { propertyType } from "@/database/properties/registry";
import type { AggregationId, PropertyDTO } from "@/database/types";
import { nowIso } from "@/lib/time";
import { eq, inArray } from "drizzle-orm";
import { type CompiledFormula, type FValue, compileFormula, runFormula } from "../../formulas";
import { formulaTypeFor, propTypeMap, toFormulaValue } from "../../formulas/bridge";
import { enqueueMany } from "../../queue/producer";
import type { Job } from "../../queue/types";
import { all, db } from "../client";
import { chunked, placeholders } from "../in-list";
import { databases, propertyValues } from "../schema";
import { loadProperties, propertyMap } from "./database";
import { inSameWorkspace, lookupContext } from "./lookup";
import { loadRows, loadValues } from "./rows";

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

export async function recomputeRows(
  databaseId: string,
  pageIds: string[],
  options: { propertyIds?: string[]; depth?: number } = {},
): Promise<number> {
  if (!pageIds.length) return 0;
  const depth = options.depth ?? 0;
  if (depth > 3) return 0;

  await propagateToRollups(databaseId, pageIds, options.propertyIds, depth);

  const props = await loadProperties(databaseId);
  const dbRow = await db().query.databases.findFirst({ where: eq(databases.pageId, databaseId) });
  const graph = dbRow?.depGraphJson ?? {};
  const typeMap = propTypeMap(props);
  const ordered = orderComputed(props, graph);
  if (!ordered.length) return 0;

  const targetIds = options.propertyIds?.length
    ? new Set(dependentsOf(graph, options.propertyIds))
    : null;
  const toCompute = targetIds ? ordered.filter((p) => targetIds.has(p.id)) : ordered;
  if (!toCompute.length) return 0;

  const compiledCache = new Map<string, CompiledFormula | null>();
  const now = new Date();
  const rows = await loadRows(pageIds, databaseId);
  const valuesByPage = new Map(rows.map((r) => [r.id, { ...r.values }]));
  const lookup = await lookupContext(
    new Map([...valuesByPage].map(([k, v]) => [k, v])),
    new Map(props.map((p) => [p.id, p])),
  );

  const rollupCache = new Map<string, unknown>();
  const stmts: any[] = [];
  const updatedAt = nowIso();

  for (const prop of toCompute) {
    for (const row of rows) {
      const values = valuesByPage.get(row.id)!;
      let result: unknown = null;

      if (prop.type === "formula") {
        let compiled = compiledCache.get(prop.id);
        if (compiled === undefined) {
          const c = compileFormula(prop.config?.expression ?? "", typeMap);
          compiled = c.ok ? c.compiled : null;
          compiledCache.set(prop.id, compiled);
        }
        if (compiled) {
          const propValues = new Map<string, FValue>();
          for (const p of props) propValues.set(p.name, toFormulaValue(p, values[p.id], lookup));
          const run = runFormula(compiled, { props: propValues, pageId: row.id, now });
          result = run.ok ? normaliseFormulaResult(run.value) : null;
        }
      }

      if (prop.type === "rollup") {
        result = await computeRollup(prop, values, rollupCache);
      }

      values[prop.id] = result;
      const core = propertyType(prop.type);
      const s = core.serialise(result as any, prop.config, lookup);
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

  return stmts.length;
}

export async function propagateToRollups(
  databaseId: string,
  pageIds: string[],
  changedPropertyIds: string[] | undefined,
  depth: number,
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
       AND rel.type = 'relation' AND rp.database_id <> ?
       AND json_extract(rel.config_json, '$.targetDatabaseId') = ?`,
    [databaseId, databaseId],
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
  for (const [relationId, targetDatabase] of byRelation) {
    const owners = new Set<string>();
    for (const slice of chunked(pageIds, 88)) {
      const linked = await all<{ from_page_id: string }>(
        `SELECT DISTINCT from_page_id FROM relations WHERE from_property_id = ? AND to_page_id IN (${placeholders(slice)})`,
        [relationId, ...slice],
      );
      for (const l of linked) owners.add(l.from_page_id);
    }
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

async function computeRollup(
  prop: PropertyDTO,
  values: Record<string, unknown>,
  cache: Map<string, unknown>,
): Promise<unknown> {
  const relationPropId = prop.config?.relationPropertyId as string | undefined;
  const targetPropId = prop.config?.targetPropertyId as string | undefined;
  const fn = (prop.config?.function ?? "count_all") as string;
  if (!relationPropId) return null;
  const related = (values[relationPropId] as string[]) ?? [];
  if (!related.length) return fn.startsWith("count") ? 0 : null;

  const relatedProp = await db().query.properties.findFirst({
    where: eq((await import("../schema")).properties.id, relationPropId),
  });
  if (relatedProp && relatedProp.databaseId !== prop.databaseId) return null;
  const targetDatabaseId = (relatedProp?.configJson as any)?.targetDatabaseId as string | undefined;
  if (!targetDatabaseId || !targetPropId) return related.length;
  if (!(await inSameWorkspace(prop.databaseId, targetDatabaseId))) return null;

  const cacheKey = `${targetDatabaseId}:${related.join(",")}:${targetPropId}:${fn}`;
  if (cache.has(cacheKey)) return cache.get(cacheKey);

  const targetProps = await propertyMap(targetDatabaseId);
  const targetProp = targetProps.get(targetPropId);
  if (!targetProp) return null;
  const targetRows = await loadRows(related, targetDatabaseId);

  const normalisedFn = fn === "count_unique" ? "count_unique_values" : fn;
  let result: unknown;
  if (normalisedFn === "show_original") {
    const core = propertyType(targetProp.type);
    result = targetRows.map((r) =>
      core.toText(r.values[targetPropId] as any, targetProp.config, {
        options: targetProp.options,
      }),
    );
  } else {
    result = aggregateRows(targetRows, targetProp, normalisedFn as AggregationId, {
      options: targetProp.options,
    });
  }
  cache.set(cacheKey, result);
  return result;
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
  const rows = await all<{ page_id: string }>(
    `SELECT d.page_id FROM databases d
     JOIN pages p ON p.id = d.page_id AND p.archived = 0
     JOIN workspace w ON w.id = p.workspace_id AND w.status = 'active'
     WHERE d.time_dependent = 1`,
  );
  return rows.map((r) => r.page_id);
}

export { inArray, loadValues, formulaTypeFor, propTypeMap, toFormulaValue };
