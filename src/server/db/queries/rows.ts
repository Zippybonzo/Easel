import { aggregateRows, sqlAggregation } from "@/database/aggregate";
import { compileFilter, evaluateFilter, filterReferencedProperties } from "@/database/filters";
import { groupRows } from "@/database/groups";
import { propertyType } from "@/database/properties/registry";
import type { LookupCtx } from "@/database/properties/registry.types";
import { sortColumnForSql, sortRows } from "@/database/sorts";
import type {
  AggregationId,
  FilterGroup,
  GroupResult,
  GroupSpec,
  PropertyDTO,
  QueryResult,
  RowDTO,
  SortSpec,
} from "@/database/types";
import { notFound } from "@/lib/errors";
import type { SessionUser } from "../../auth/session";
import { all, db } from "../client";
import { chunked, placeholders } from "../in-list";
import { propertyMap } from "./database";
import { lookupContext } from "./lookup";

const META_TYPES = new Set([
  "created_time",
  "last_edited_time",
  "created_by",
  "last_edited_by",
  "verification",
]);

const metaSubquery = (type: string): string => {
  switch (type) {
    case "created_time":
      return "SELECT id AS page_id, created_at AS value_text, created_at AS value_date, NULL AS value_date_end, NULL AS value_number, json_quote(created_at) AS value_json FROM pages";
    case "last_edited_time":
      return "SELECT id AS page_id, COALESCE(last_edited_at, updated_at) AS value_text, COALESCE(last_edited_at, updated_at) AS value_date, NULL AS value_date_end, NULL AS value_number, json_quote(COALESCE(last_edited_at, updated_at)) AS value_json FROM pages";
    case "verification":
      return "SELECT id AS page_id, CASE WHEN verified_at IS NULL THEN 'unverified' WHEN verification_expires_at IS NOT NULL AND verification_expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN 'expired' ELSE 'verified' END AS value_text, verified_at AS value_date, verification_expires_at AS value_date_end, CASE WHEN verified_at IS NULL THEN NULL ELSE 1 END AS value_number, CASE WHEN verified_at IS NULL THEN NULL ELSE json_object('verifiedBy', verified_by, 'verifiedAt', verified_at, 'expiresAt', verification_expires_at) END AS value_json FROM pages";
    case "created_by":
      return "SELECT id AS page_id, created_by AS value_text, NULL AS value_date, NULL AS value_date_end, NULL AS value_number, json_array(created_by) AS value_json FROM pages";
    default:
      return "SELECT id AS page_id, last_edited_by AS value_text, NULL AS value_date, NULL AS value_date_end, NULL AS value_number, json_array(last_edited_by) AS value_json FROM pages";
  }
};

export type QueryOptions = {
  databaseId: string;
  filter?: FilterGroup | null;
  sorts?: SortSpec[];
  groupBy?: GroupSpec | null;
  subGroupBy?: GroupSpec | null;
  search?: string;
  limit?: number;
  cursor?: string | null;
  userId?: string | null;
  includeAggregations?: boolean;
  aggregations?: Record<string, AggregationId>;
  includeTemplates?: boolean;
  includeArchived?: boolean;
  pageIds?: string[];
  viewer?: SessionUser | null;
};

type JoinPlan = {
  joins: string[];
  params: unknown[];
  aliasFor: (propertyId: string) => string;
};

function buildJoins(props: Map<string, PropertyDTO>, needed: string[]): JoinPlan {
  const joins: string[] = [];
  const params: unknown[] = [];
  const aliases = new Map<string, string>();
  let i = 0;
  for (const propId of needed) {
    const prop = props.get(propId);
    if (!prop || aliases.has(propId)) continue;
    const alias = `pv${i++}`;
    aliases.set(propId, alias);
    if (META_TYPES.has(prop.type)) {
      joins.push(`LEFT JOIN (${metaSubquery(prop.type)}) AS ${alias} ON ${alias}.page_id = p.id`);
    } else {
      joins.push(
        `LEFT JOIN property_values AS ${alias} ON ${alias}.page_id = p.id AND ${alias}.property_id = ?`,
      );
      params.push(propId);
    }
  }
  return { joins, params, aliasFor: (id) => aliases.get(id) ?? "pv_missing" };
}

export async function queryRows(options: QueryOptions): Promise<QueryResult> {
  const props = await propertyMap(options.databaseId);
  const now = new Date();
  const limit = Math.min(options.limit ?? 50, 10000);
  const offset = options.cursor ? Number(atob(options.cursor)) || 0 : 0;

  const filterProps = filterReferencedProperties(options.filter ?? null);
  const sortProps = (options.sorts ?? []).map((s) => s.property);
  const needed = [...new Set([...filterProps, ...sortProps])];
  const plan = buildJoins(props, needed);

  const where: string[] = ["p.database_id = ?"];
  const whereParams: unknown[] = [options.databaseId];
  if (!options.includeArchived) where.push("p.archived = 0");
  if (!options.includeTemplates)
    where.push(
      "(p.properties_cache_json IS NULL OR json_extract(p.properties_cache_json, '$.__is_template') IS NOT 1)",
    );
  else where.push("json_extract(p.properties_cache_json, '$.__is_template') IS 1");
  if (options.pageIds?.length) {
    where.push(`p.id IN (${options.pageIds.map(() => "?").join(",")})`);
    whereParams.push(...options.pageIds);
  }

  const compiled = compileFilter(options.filter ?? null, {
    properties: props,
    now,
    userId: options.userId,
    aliasFor: plan.aliasFor,
  });
  if (compiled.sql) {
    where.push(compiled.sql.sql);
    whereParams.push(...compiled.sql.params);
  }

  if (options.search?.trim()) {
    where.push(
      "(p.title LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM property_values sv WHERE sv.page_id = p.id AND sv.value_text LIKE ? ESCAPE '\\'))",
    );
    const term = `%${options.search.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    whereParams.push(term, term);
  }

  const needsJsFilter = compiled.jsOnly.length > 0;

  const orderParts: string[] = [];
  for (const sort of options.sorts ?? []) {
    const prop = props.get(sort.property);
    if (!prop) continue;
    const alias = plan.aliasFor(prop.id);
    const col = sortColumnForSql(prop);
    const expr = col === "p.title" ? "p.title" : `${alias}.${col}`;
    orderParts.push(
      `${expr} ${sort.direction === "desc" ? "DESC" : "ASC"} ${sort.direction === "desc" ? "NULLS LAST" : "NULLS LAST"}`,
    );
  }
  orderParts.push("p.sort_index ASC", "p.id ASC");

  const baseSql = `FROM pages p ${plan.joins.join(" ")} WHERE ${where.join(" AND ")}`;
  const baseParams = [...plan.params, ...whereParams];

  const countRow = await all<{ n: number }>(
    `SELECT COUNT(DISTINCT p.id) AS n ${baseSql}`,
    baseParams,
  );
  const total = countRow[0]?.n ?? 0;

  const fetchLimit =
    needsJsFilter || options.groupBy ? Math.min(10000, Math.max(limit, total)) : limit;
  const rowsSql = `SELECT DISTINCT p.id, p.title, p.icon_json, p.cover_json, p.sort_index, p.created_at, p.created_by, p.last_edited_at, p.last_edited_by, p.archived, p.properties_cache_json, p.verified_by, p.verified_at, p.verification_expires_at ${baseSql} ORDER BY ${orderParts.join(", ")} LIMIT ? OFFSET ?`;
  const pageRows = await all<any>(rowsSql, [
    ...baseParams,
    fetchLimit + 1,
    needsJsFilter || options.groupBy ? 0 : offset,
  ]);

  const hasMore = pageRows.length > fetchLimit;
  const sliced = pageRows.slice(0, fetchLimit);
  const ids = sliced.map((r) => r.id as string);
  const values = await loadValues(ids, props);
  const lookup = await lookupContext(values, props, options.viewer);

  let rows: RowDTO[] = sliced.map((r) => toRowDTO(r, values.get(r.id) ?? {}, props));

  if (needsJsFilter) {
    rows = rows.filter((row) =>
      compiled.jsOnly.every((cond) =>
        evaluateFilter(row, cond, { properties: props, now, userId: options.userId }),
      ),
    );
  }

  if ((options.sorts ?? []).length && needsJsFilter)
    rows = sortRows(rows, options.sorts ?? [], props, lookup);

  const aggregations = options.includeAggregations
    ? await computeAggregations(options, props, baseSql, baseParams, rows, lookup, plan)
    : undefined;

  let groups: GroupResult[] | undefined;
  if (options.groupBy) {
    groups = groupRows(rows, options.groupBy, props, lookup);
    if (options.subGroupBy) {
      for (const g of groups)
        g.subGroups = groupRows(g.rows ?? [], options.subGroupBy, props, lookup);
    }
    if (options.aggregations)
      for (const g of groups)
        g.aggregations = aggregateGroup(g.rows ?? [], props, options.aggregations, lookup);
  }

  const paged = needsJsFilter || options.groupBy ? rows.slice(offset, offset + limit) : rows;
  const nextCursor =
    needsJsFilter || options.groupBy
      ? offset + limit < rows.length
        ? btoa(String(offset + limit))
        : null
      : hasMore
        ? btoa(String(offset + limit))
        : null;

  return {
    rows: options.groupBy ? rows : paged,
    groups,
    aggregations,
    nextCursor,
    total: needsJsFilter ? rows.length : total,
  };
}

function aggregateGroup(
  rows: RowDTO[],
  props: Map<string, PropertyDTO>,
  specs: Record<string, AggregationId>,
  lookup: LookupCtx,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [propId, agg] of Object.entries(specs)) {
    const prop = props.get(propId);
    if (!prop || agg === "none") continue;
    out[propId] = aggregateRows(rows, prop, agg, lookup);
  }
  return out;
}

async function computeAggregations(
  options: QueryOptions,
  props: Map<string, PropertyDTO>,
  baseSql: string,
  baseParams: unknown[],
  rows: RowDTO[],
  lookup: LookupCtx,
  plan: JoinPlan,
): Promise<Record<string, unknown>> {
  const specs = options.aggregations ?? {};
  const out: Record<string, unknown> = {};
  for (const [propId, agg] of Object.entries(specs)) {
    const prop = props.get(propId);
    if (!prop || agg === "none") continue;
    const alias = plan.aliasFor(propId);
    const sqlExpr = alias !== "pv_missing" ? sqlAggregation(agg, alias) : null;
    if (sqlExpr) {
      const res = await all<{ v: number | string | null }>(
        `SELECT ${sqlExpr} AS v ${baseSql}`,
        baseParams,
      );
      out[propId] = res[0]?.v ?? null;
    } else {
      out[propId] = aggregateRows(rows, prop, agg, lookup);
    }
  }
  return out;
}

export function toRowDTO(
  r: any,
  values: Record<string, unknown>,
  props: Map<string, PropertyDTO>,
): RowDTO {
  const cache = parseJson(r.properties_cache_json) ?? {};
  const merged: Record<string, unknown> = {};
  for (const [id, prop] of props) {
    if (prop.type === "created_time") merged[id] = r.created_at;
    else if (prop.type === "last_edited_time") merged[id] = r.last_edited_at ?? r.created_at;
    else if (prop.type === "created_by") merged[id] = r.created_by ? [r.created_by] : [];
    else if (prop.type === "last_edited_by")
      merged[id] = r.last_edited_by ? [r.last_edited_by] : [];
    else if (prop.type === "verification")
      merged[id] = r.verified_at
        ? {
            verifiedBy: r.verified_by,
            verifiedAt: r.verified_at,
            expiresAt: r.verification_expires_at ?? null,
          }
        : null;
    else merged[id] = values[id] ?? propertyType(prop.type).empty();
  }
  return {
    id: r.id,
    title: r.title ?? "",
    icon: parseJson(r.icon_json),
    cover: parseJson(r.cover_json),
    sortIndex: r.sort_index ?? 0,
    createdAt: r.created_at,
    createdBy: r.created_by ?? null,
    lastEditedAt: r.last_edited_at ?? null,
    lastEditedBy: r.last_edited_by ?? null,
    archived: !!r.archived,
    isTemplate: (cache as any).__is_template === true,
    values: merged,
  };
}

const parseJson = (v: unknown) => {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};

export async function loadValues(
  pageIds: string[],
  props: Map<string, PropertyDTO>,
): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>();
  for (const slice of chunked(pageIds)) {
    const rows = await all<{ page_id: string; property_id: string; value_json: string | null }>(
      `SELECT page_id, property_id, value_json FROM property_values WHERE page_id IN (${placeholders(slice)})`,
      slice,
    );
    for (const row of rows) {
      const bucket = out.get(row.page_id) ?? {};
      bucket[row.property_id] = parseJson(row.value_json);
      out.set(row.page_id, bucket);
    }
  }
  for (const id of pageIds) if (!out.has(id)) out.set(id, {});
  return out;
}

export async function loadRow(pageId: string, databaseId: string): Promise<RowDTO | null> {
  const props = await propertyMap(databaseId);
  const rows = await all<any>(
    "SELECT id, title, icon_json, cover_json, sort_index, created_at, created_by, last_edited_at, last_edited_by, archived, properties_cache_json, verified_by, verified_at, verification_expires_at FROM pages WHERE id = ? AND database_id = ?",
    [pageId, databaseId],
  );
  if (!rows.length) return null;
  const values = await loadValues([pageId], props);
  return toRowDTO(rows[0], values.get(pageId) ?? {}, props);
}

export async function loadRows(pageIds: string[], databaseId: string): Promise<RowDTO[]> {
  if (!pageIds.length) return [];
  const props = await propertyMap(databaseId);
  const rows: any[] = [];
  for (const slice of chunked([...new Set(pageIds)], 89))
    rows.push(
      ...(await all<any>(
        `SELECT id, title, icon_json, cover_json, sort_index, created_at, created_by, last_edited_at, last_edited_by, archived, properties_cache_json, verified_by, verified_at, verification_expires_at FROM pages WHERE database_id = ? AND id IN (${placeholders(slice)})`,
        [databaseId, ...slice],
      )),
    );
  const values = await loadValues(
    rows.map((r) => r.id),
    props,
  );
  return rows.map((r) => toRowDTO(r, values.get(r.id) ?? {}, props));
}

export async function requireRowsOf(databaseId: string, pageIds: string[]): Promise<void> {
  const unique = [...new Set(pageIds)];
  let found = 0;
  for (const slice of chunked(unique, 89)) {
    const counted = await all<{ n: number }>(
      `SELECT COUNT(*) AS n FROM pages WHERE database_id = ? AND id IN (${placeholders(slice)})`,
      [databaseId, ...slice],
    );
    found += counted[0]?.n ?? 0;
  }
  if (found !== unique.length) throw notFound("Some of these rows are not in this database");
}

export { db };
