import { aggregateRows, sqlAggregation } from "@/database/aggregate";
import { compileFilter, evaluateFilter, filterReferencedProperties } from "@/database/filters";
import { groupRowsWithHidden } from "@/database/groups";
import { propertyType } from "@/database/properties/registry";
import type { LookupCtx } from "@/database/properties/registry.types";
import { sortRows, sortsNeedJs, sqlSortTerm } from "@/database/sorts";
import type {
  AggregationId,
  DateWindow,
  FilterGroup,
  GroupResult,
  GroupSpec,
  PropertyDTO,
  QueryResult,
  RowDTO,
  SortSpec,
} from "@/database/types";
import { forbidden, notFound } from "@/lib/errors";
import type { SessionUser } from "../../auth/session";
import { all, db, raw } from "../client";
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
  groupKey?: string;
  userId?: string | null;
  timezone?: string;
  weekStart?: 0 | 1;
  dateWindow?: DateWindow | null;
  includeAggregations?: boolean;
  aggregations?: Record<string, AggregationId>;
  includeTemplates?: boolean;
  includeArchived?: boolean;
  pageIds?: string[];
  viewer?: SessionUser | null;
  /** The database's property map, when the caller has already loaded it. */
  properties?: Map<string, PropertyDTO>;
};

type JoinPlan = {
  joins: string[];
  params: unknown[];
  aliasFor: (propertyId: string) => string;
};

const MAX_CANDIDATES = 10000;
const STATEMENTS_PER_BATCH = 20;

type Query = { sql: string; params: unknown[] };

async function readAll<T>(queries: Query[]): Promise<T[][]> {
  if (queries.length <= 1)
    return Promise.all(queries.map((query) => all<T>(query.sql, query.params)));
  const d1 = raw();
  const groups = await Promise.all(
    chunked(queries, STATEMENTS_PER_BATCH).map(async (group) =>
      (
        await d1.batch<T>(
          group.map((query) => d1.prepare(query.sql).bind(...(query.params as any[]))),
        )
      ).map((result) => result.results ?? []),
    ),
  );
  return groups.flat();
}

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

const encodeCursor = (offset: number) => btoa(String(offset));

const OPTION_TYPES = ["select", "multi_select", "status"];
const NAME_TYPES = [...OPTION_TYPES, "person"];
const sqlList = (types: string[]) => types.map((t) => `'${t}'`).join(",");
const personName = (alias: string) => `COALESCE(${alias}.global_name, ${alias}.username)`;

/**
 * Select, status and person values keep a text snapshot of the names they had when written,
 * which goes stale when an option or person is renamed, so those match on the current names
 * through `select_options` and `users` instead. Every branch is a primary-key or index lookup
 * per candidate row, on top of the `database_id` range the query already scans.
 */
export function searchClause(
  search: string | undefined,
  databaseId: string,
  props: Map<string, PropertyDTO>,
): { sql: string; params: unknown[] } | null {
  const trimmed = search?.trim();
  if (!trimmed) return null;
  const term = `%${trimmed.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const types = new Set([...props.values()].map((p) => p.type));
  const has = (list: string[]) => list.some((t) => types.has(t as PropertyDTO["type"]));
  const parts = ["p.title LIKE ? ESCAPE '\\'"];
  const params: unknown[] = [term];
  const namedProps = `SELECT id FROM properties WHERE database_id = ? AND type IN (${sqlList(NAME_TYPES)})`;
  parts.push(
    `EXISTS (SELECT 1 FROM property_values sv WHERE sv.page_id = p.id AND sv.value_text LIKE ? ESCAPE '\\'${
      has(NAME_TYPES) ? ` AND sv.property_id NOT IN (${namedProps})` : ""
    })`,
  );
  params.push(term);
  if (has(NAME_TYPES)) params.push(databaseId);
  const items = (alias: string) =>
    `json_each(CASE WHEN json_valid(${alias}.value_json) THEN ${alias}.value_json END)`;
  if (has(OPTION_TYPES)) {
    parts.push(
      `EXISTS (SELECT 1 FROM property_values ov JOIN ${items("ov")} oj JOIN select_options so ON so.id = oj.value WHERE ov.page_id = p.id AND ov.property_id IN (SELECT id FROM properties WHERE database_id = ? AND type IN (${sqlList(OPTION_TYPES)})) AND so.name LIKE ? ESCAPE '\\')`,
    );
    params.push(databaseId, term);
  }
  if (types.has("person")) {
    parts.push(
      `EXISTS (SELECT 1 FROM property_values uv JOIN ${items("uv")} uj JOIN users u ON u.id = uj.value WHERE uv.page_id = p.id AND uv.property_id IN (SELECT id FROM properties WHERE database_id = ? AND type = 'person') AND ${personName("u")} LIKE ? ESCAPE '\\')`,
    );
    params.push(databaseId, term);
  }
  for (const [type, column] of [
    ["created_by", "created_by"],
    ["last_edited_by", "last_edited_by"],
  ] as const) {
    if (!types.has(type)) continue;
    parts.push(
      `EXISTS (SELECT 1 FROM users mu WHERE mu.id = p.${column} AND ${personName("mu")} LIKE ? ESCAPE '\\')`,
    );
    params.push(term);
  }
  return { sql: `(${parts.join(" OR ")})`, params };
}

/**
 * Rows restricted on the row itself (docs/permissions.md) leave the query for anyone not added
 * to them; a restriction set on the database or above it already decided who opens the
 * database at all. "Added" means shared on the row directly, not inherited from the database.
 */
const HIDDEN_ROW_SQL = `NOT EXISTS (SELECT 1 FROM page_shares rs WHERE rs.page_id = p.id AND rs.subject_type = 'restricted' AND rs.inherited = 0 AND rs.role = 'none' AND NOT EXISTS (SELECT 1 FROM page_shares us WHERE us.page_id = p.id AND us.subject_type = 'user' AND us.inherited = 0 AND us.subject_id = ?))`;

/** Marks rows carrying their own restriction, for the lock shown on them. */
async function markRestrictedRows(result: QueryResult, viewerId: string): Promise<void> {
  const rows = result.rows;
  if (!rows.length) return;
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const slice of chunked([...byId.keys()], 90)) {
    const found = await all<{ page_id: string; role: string; member: number; people: number }>(
      `SELECT rs.page_id, rs.role,
         EXISTS (SELECT 1 FROM page_shares us WHERE us.page_id = rs.page_id AND us.subject_type = 'user' AND us.inherited = 0 AND us.subject_id = ?) AS member,
         (SELECT COUNT(*) FROM page_shares us WHERE us.page_id = rs.page_id AND us.subject_type = 'user' AND us.inherited = 0) AS people
       FROM page_shares rs WHERE rs.subject_type = 'restricted' AND rs.inherited = 0 AND rs.page_id IN (${placeholders(slice)})`,
      [viewerId, ...slice],
    );
    for (const f of found) {
      const row = byId.get(f.page_id);
      if (row)
        row.restricted = {
          mode: f.role === "none" ? "hidden" : "comment",
          member: !!f.member,
          people: Number(f.people),
        };
    }
  }
}

/**
 * Rows among these that this person may not change because the row is restricted and they
 * weren't added with edit access. Only rows with a restriction of their own are resolved; every
 * other row's access is the database's, which the route has already checked.
 */
export async function lockedRowIds(user: SessionUser, pageIds: string[]): Promise<Set<string>> {
  const restricted: string[] = [];
  for (const slice of chunked([...new Set(pageIds)], 90))
    for (const row of await all<{ page_id: string }>(
      `SELECT page_id FROM page_shares WHERE subject_type = 'restricted' AND inherited = 0 AND page_id IN (${placeholders(slice)})`,
      slice,
    ))
      restricted.push(row.page_id);
  const out = new Set<string>();
  if (!restricted.length) return out;
  const { resolvePagePermissions } = await import("../../permissions/resolve");
  for (const [id, level] of await resolvePagePermissions(user, restricted))
    if (level !== "edit" && level !== "full") out.add(id);
  return out;
}

export async function requireRowsEditable(user: SessionUser, pageIds: string[]): Promise<void> {
  if ((await lockedRowIds(user, pageIds)).size)
    throw forbidden(
      "Some of these rows are restricted: only the people added to them can change them",
    );
}

export async function queryRows(options: QueryOptions): Promise<QueryResult> {
  const result = await queryRowsUnmarked(options);
  await markRestrictedRows(result, options.viewer?.id ?? options.userId ?? "");
  return result;
}

async function queryRowsUnmarked(options: QueryOptions): Promise<QueryResult> {
  const props = options.properties ?? (await propertyMap(options.databaseId));
  const now = new Date();
  const limit = Math.min(options.limit ?? 50, MAX_CANDIDATES);
  const offset = options.cursor ? Number(atob(options.cursor)) || 0 : 0;
  const sorts = (options.sorts ?? []).filter((s) => props.has(s.property));
  // A group on a deleted property would show a headerless "All" section, so it is ignored.
  const grouped = !!options.groupBy && props.has(options.groupBy.propertyId);
  const aggSpecs = options.aggregations ?? {};
  const aggPropIds = Object.entries(aggSpecs)
    .filter(([id, agg]) => props.has(id) && agg !== "none")
    .map(([id]) => id);

  const dateWindow =
    options.dateWindow && props.has(options.dateWindow.propertyId) ? options.dateWindow : null;
  const lightProps = [
    ...new Set([
      ...sorts.map((s) => s.property),
      ...(options.groupBy ? [options.groupBy.propertyId] : []),
      ...(options.subGroupBy ? [options.subGroupBy.propertyId] : []),
      ...aggPropIds,
    ]),
  ].filter((id) => props.has(id));
  const needed = [
    ...new Set([
      ...filterReferencedProperties(options.filter ?? null),
      ...lightProps,
      ...(dateWindow
        ? [dateWindow.propertyId, ...(dateWindow.endPropertyId ? [dateWindow.endPropertyId] : [])]
        : []),
    ]),
  ];
  const plan = buildJoins(props, needed);

  const where: string[] = ["p.database_id = ?", HIDDEN_ROW_SQL];
  const whereParams: unknown[] = [options.databaseId, options.viewer?.id ?? options.userId ?? ""];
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
    timezone: options.timezone,
    weekStart: options.weekStart,
    aliasFor: plan.aliasFor,
  });
  if (compiled.sql) {
    where.push(compiled.sql.sql);
    whereParams.push(...compiled.sql.params);
  }

  if (dateWindow) {
    const start = `${plan.aliasFor(dateWindow.propertyId)}.value_date`;
    const endAlias = dateWindow.endPropertyId ? plan.aliasFor(dateWindow.endPropertyId) : null;
    const end = endAlias
      ? `COALESCE(${endAlias}.value_date_end, ${endAlias}.value_date, ${start})`
      : `COALESCE(${plan.aliasFor(dateWindow.propertyId)}.value_date_end, ${start})`;
    where.push(`(${start} IS NOT NULL AND ${start} < ? AND ${end} >= ?)`);
    whereParams.push(dateWindow.to, dateWindow.from);
  }

  const search = searchClause(options.search, options.databaseId, props);
  if (search) {
    where.push(search.sql);
    whereParams.push(...search.params);
  }

  const residual = compiled.residual;
  const fast = !residual && !grouped && !sortsNeedJs(sorts, props);

  const baseSql = `FROM pages p ${plan.joins.join(" ")} WHERE ${where.join(" AND ")}`;
  const baseParams = [...plan.params, ...whereParams];

  const countQuery: Query = {
    sql: `SELECT COUNT(DISTINCT p.id) AS n ${baseSql}`,
    params: baseParams,
  };
  const aggExprs = options.includeAggregations
    ? sqlAggregations(aggSpecs, props, plan, !!residual)
    : [];
  const aggQuery: Query[] = aggExprs.length
    ? [
        {
          sql: `SELECT ${aggExprs.map((e, i) => `${e.expr} AS v${i}`).join(", ")} ${baseSql}`,
          params: baseParams,
        },
      ]
    : [];

  const rowColumns =
    "p.id, p.title, p.icon_json, p.cover_json, p.sort_index, p.created_at, p.created_by, p.last_edited_at, p.last_edited_by, p.archived, p.properties_cache_json, p.verified_by, p.verified_at, p.verification_expires_at";

  if (fast) {
    const orderParts: string[] = [];
    for (const sort of sorts) {
      const prop = props.get(sort.property)!;
      const term = sqlSortTerm(prop, plan.aliasFor(prop.id), sort.direction);
      if (term) orderParts.push(term.sql);
    }
    orderParts.push("p.sort_index ASC", "p.id ASC");
    const [countRows, pageRows, aggRows] = await readAll<any>([
      countQuery,
      {
        sql: `SELECT DISTINCT ${rowColumns} ${baseSql} ORDER BY ${orderParts.join(", ")} LIMIT ? OFFSET ?`,
        params: [...baseParams, limit + 1, offset],
      },
      ...aggQuery,
    ]);
    const countTotal = countRows![0]?.n ?? 0;
    const hasMore = pageRows!.length > limit;
    const sliced = pageRows!.slice(0, limit);
    const values = await loadValues(
      sliced.map((r) => r.id as string),
      props,
    );
    const lookup = await lookupContext(values, props, options.viewer);
    const rows = sliced.map((r) => toRowDTO(r, values.get(r.id) ?? {}, props));
    const aggregations = options.includeAggregations
      ? await computeAggregations(aggSpecs, props, aggExprs, aggRows?.[0], lookup, async () =>
          fetchLight(baseSql, baseParams, plan, props, aggPropIds),
        )
      : undefined;
    return {
      rows,
      aggregations,
      nextCursor: hasMore ? encodeCursor(offset + limit) : null,
      total: countTotal,
    };
  }

  let candidates: RowDTO[];
  let countTotal = 0;
  let aggRow: Record<string, unknown> | undefined;
  if (residual) {
    const raw = await all<any>(
      `SELECT DISTINCT ${rowColumns} ${baseSql} ORDER BY p.sort_index ASC, p.id ASC LIMIT ?`,
      [...baseParams, MAX_CANDIDATES],
    );
    const values = await loadValues(
      raw.map((r) => r.id as string),
      props,
    );
    candidates = raw
      .map((r) => toRowDTO(r, values.get(r.id) ?? {}, props))
      .filter((row) =>
        evaluateFilter(row, residual, {
          properties: props,
          now,
          userId: options.userId,
          timezone: options.timezone,
          weekStart: options.weekStart,
        }),
      );
  } else {
    const light = lightQuery(baseSql, baseParams, plan, props, lightProps);
    const [countRows, lightRows, aggRows] = await readAll<any>([
      countQuery,
      light.query,
      ...aggQuery,
    ]);
    countTotal = countRows![0]?.n ?? 0;
    candidates = light.parse(lightRows!);
    aggRow = aggRows?.[0];
  }
  const hydratedAll = !!residual;

  const candidateValues = new Map(candidates.map((r) => [r.id, r.values]));
  const lookup = await lookupContext(candidateValues, props, options.viewer);
  if (sorts.length) candidates = sortRows(candidates, sorts, props, lookup);
  const total = residual ? candidates.length : countTotal;

  const hydrate = async (list: RowDTO[]): Promise<RowDTO[]> => {
    if (hydratedAll || !list.length) return list;
    const full = await loadRowsWithProps(
      list.map((r) => r.id),
      options.databaseId,
      props,
    );
    const byId = new Map(full.map((r) => [r.id, r]));
    return list.map((r) => byId.get(r.id) ?? r);
  };

  const aggregations = options.includeAggregations
    ? await computeAggregations(aggSpecs, props, aggExprs, aggRow, lookup, async () => candidates)
    : undefined;

  if (!grouped) {
    const page = candidates.slice(offset, offset + limit);
    return {
      rows: await hydrate(page),
      aggregations,
      nextCursor: offset + limit < candidates.length ? encodeCursor(offset + limit) : null,
      total,
    };
  }

  const split = groupRowsWithHidden(candidates, options.groupBy!, props, lookup);
  let groups = split.groups;
  const hiddenGroups = split.hidden.map((g) => ({
    key: g.key,
    label: g.label,
    color: g.color,
    count: g.count,
  }));
  if (options.aggregations)
    for (const g of groups) g.aggregations = aggregateGroup(g.rows ?? [], props, aggSpecs, lookup);
  const single = options.groupKey !== undefined;
  if (single) groups = groups.filter((g) => g.key === options.groupKey);
  const groupOffset = single ? offset : 0;
  const pageRows: RowDTO[] = [];
  for (const g of groups) {
    const everything = g.rows ?? [];
    g.rows = everything.slice(groupOffset, groupOffset + limit);
    g.nextCursor =
      groupOffset + limit < everything.length ? encodeCursor(groupOffset + limit) : null;
    pageRows.push(...g.rows);
  }
  const full = await hydrate(pageRows);
  const fullById = new Map(full.map((r) => [r.id, r]));
  for (const g of groups) {
    g.rows = (g.rows ?? []).map((r) => fullById.get(r.id) ?? r);
    if (options.subGroupBy && props.has(options.subGroupBy.propertyId))
      g.subGroups = groupRowsWithHidden(g.rows, options.subGroupBy, props, lookup).groups;
  }
  return {
    rows: groups.flatMap((g) => g.rows ?? []),
    groups,
    hiddenGroups,
    aggregations,
    nextCursor: single ? (groups[0]?.nextCursor ?? null) : null,
    total,
  };
}

function lightQuery(
  baseSql: string,
  baseParams: unknown[],
  plan: JoinPlan,
  props: Map<string, PropertyDTO>,
  propIds: string[],
): { query: Query; parse: (raw: any[]) => RowDTO[] } {
  const ids = propIds.filter((id) => props.has(id) && plan.aliasFor(id) !== "pv_missing");
  const columns = ids.map((id, i) => `${plan.aliasFor(id)}.value_json AS v${i}`);
  return {
    query: {
      sql: `SELECT DISTINCT p.id AS id, p.title AS title, p.sort_index AS sort_index${columns.length ? `, ${columns.join(", ")}` : ""} ${baseSql} ORDER BY p.sort_index ASC, p.id ASC LIMIT ?`,
      params: [...baseParams, MAX_CANDIDATES],
    },
    parse: (raw) =>
      raw.map((r) => {
        const values: Record<string, unknown> = {};
        ids.forEach((id, i) => {
          const prop = props.get(id)!;
          values[id] = parseJson(r[`v${i}`]) ?? propertyType(prop.type).empty();
        });
        return {
          id: r.id,
          title: r.title ?? "",
          sortIndex: r.sort_index ?? 0,
          createdAt: "",
          archived: false,
          values,
        } satisfies RowDTO;
      }),
  };
}

async function fetchLight(
  baseSql: string,
  baseParams: unknown[],
  plan: JoinPlan,
  props: Map<string, PropertyDTO>,
  propIds: string[],
): Promise<RowDTO[]> {
  const light = lightQuery(baseSql, baseParams, plan, props, propIds);
  return light.parse(await all<any>(light.query.sql, light.query.params));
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

function sqlAggregations(
  specs: Record<string, AggregationId>,
  props: Map<string, PropertyDTO>,
  plan: JoinPlan,
  jsOnly: boolean,
): { propId: string; expr: string }[] {
  const out: { propId: string; expr: string }[] = [];
  for (const [propId, agg] of Object.entries(specs)) {
    const prop = props.get(propId);
    if (!prop || agg === "none") continue;
    const alias = plan.aliasFor(propId);
    const expr = !jsOnly && alias !== "pv_missing" ? sqlAggregation(agg, alias) : null;
    if (expr) out.push({ propId, expr });
  }
  return out;
}

async function computeAggregations(
  specs: Record<string, AggregationId>,
  props: Map<string, PropertyDTO>,
  sqlExprs: { propId: string; expr: string }[],
  sqlRow: Record<string, unknown> | undefined,
  lookup: LookupCtx,
  getRows: () => Promise<RowDTO[]>,
): Promise<Record<string, unknown>> {
  const fromSql = new Map(sqlExprs.map((e, i) => [e.propId, sqlRow?.[`v${i}`] ?? null]));
  const out: Record<string, unknown> = {};
  let rows: RowDTO[] | null = null;
  for (const [propId, agg] of Object.entries(specs)) {
    const prop = props.get(propId);
    if (!prop || agg === "none") continue;
    if (fromSql.has(propId)) {
      out[propId] = fromSql.get(propId);
    } else {
      rows ??= await getRows();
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

type ValueRow = { page_id: string; property_id: string; value_json: string | null };

const valuesQuery = (slice: string[]): Query => ({
  sql: `SELECT page_id, property_id, value_json FROM property_values WHERE page_id IN (${placeholders(slice)})`,
  params: slice,
});

function collectValues(
  results: ValueRow[][],
  pageIds: string[],
): Map<string, Record<string, unknown>> {
  const out = new Map<string, Record<string, unknown>>();
  for (const rows of results)
    for (const row of rows) {
      const bucket = out.get(row.page_id) ?? {};
      bucket[row.property_id] = parseJson(row.value_json);
      out.set(row.page_id, bucket);
    }
  for (const id of pageIds) if (!out.has(id)) out.set(id, {});
  return out;
}

export async function loadValues(
  pageIds: string[],
  props: Map<string, PropertyDTO>,
): Promise<Map<string, Record<string, unknown>>> {
  return collectValues(await readAll<ValueRow>(chunked(pageIds).map(valuesQuery)), pageIds);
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
  return loadRowsWithProps(pageIds, databaseId, await propertyMap(databaseId));
}

export async function loadRowsWithProps(
  pageIds: string[],
  databaseId: string,
  props: Map<string, PropertyDTO>,
): Promise<RowDTO[]> {
  if (!pageIds.length) return [];
  const unique = [...new Set(pageIds)];
  const pageSlices = chunked(unique, 89);
  const results = await readAll<any>([
    ...pageSlices.map((slice) => ({
      sql: `SELECT id, title, icon_json, cover_json, sort_index, created_at, created_by, last_edited_at, last_edited_by, archived, properties_cache_json, verified_by, verified_at, verification_expires_at FROM pages WHERE database_id = ? AND id IN (${placeholders(slice)})`,
      params: [databaseId, ...slice],
    })),
    ...chunked(unique).map(valuesQuery),
  ]);
  const rows = results.slice(0, pageSlices.length).flat();
  const values = collectValues(
    results.slice(pageSlices.length),
    rows.map((r) => r.id),
  );
  return rows.map((r) => toRowDTO(r, values.get(r.id) ?? {}, props));
}

export async function requireRowsOf(databaseId: string, pageIds: string[]): Promise<void> {
  const unique = [...new Set(pageIds)];
  const counted = await readAll<{ n: number }>(
    chunked(unique, 89).map((slice) => ({
      sql: `SELECT COUNT(*) AS n FROM pages WHERE database_id = ? AND id IN (${placeholders(slice)})`,
      params: [databaseId, ...slice],
    })),
  );
  const found = counted.reduce((total, rows) => total + (rows[0]?.n ?? 0), 0);
  if (found !== unique.length) throw notFound("Some of these rows are not in this database");
}

export { db };
