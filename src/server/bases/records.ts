import { operatorKind } from "@/bases/operators";
import { type DateBucket, completeSeries } from "@/bases/time-series";
import type {
  AggregateFn,
  BaseField,
  FilterGroup,
  GroupInfo,
  QueryResult,
  RecordDTO,
  SortSpec,
} from "@/bases/types";
import { STORED_TYPES } from "@/bases/types";
import { ValueError, coerceForStorage, fromStorage } from "@/bases/values";
import { badRequest, notFound } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { applyFormulas } from "./formula";
import { alias, columnName, junctionName, quoteColumn, tableName } from "./ident";
import type { OpenBase } from "./registry";
import { requireWritable } from "./restrictions";
import { fieldsOf } from "./schema";
import {
  type CompileContext,
  type Frag,
  aggregateSql,
  compose,
  filterSql,
  frag,
  groupKeyExpr,
  groupOrderExpr,
  join,
  orderSql,
  p,
  searchSql,
  valueExpr,
} from "./sql";
import { MAX_PARAMS, type Statement } from "./store";

export function compileContext(open: OpenBase, now?: Date): CompileContext {
  return {
    prefix: open.store.prefix,
    tables: new Map(open.schema.tables.map((t) => [t.id, t])),
    fields: new Map(open.schema.fields.map((f) => [f.id, f])),
    me: open.userId,
    now,
  };
}

export type QueryInput = {
  tableId: string;
  filter?: FilterGroup | null;
  /** A second filter applied on top (interface filter controls, automation finds). */
  extraFilter?: FilterGroup | null;
  sorts?: SortSpec[];
  search?: string;
  groupBy?: { fieldId: string; dir: "asc" | "desc" } | null;
  offset?: number;
  limit?: number;
  /** Keyset pagination by id, only when no sort or group applies. */
  after?: number | null;
  ids?: number[];
  fieldIds?: string[];
  idsOnly?: boolean;
  withTotal?: boolean;
  withGroups?: boolean;
  /** Column summaries to work out per group as well (the grid's group headers). */
  groupAggregates?: Record<string, AggregateFn>;
} & RowScope;

/**
 * Limits a published app places on a read, on top of its filters. Neither can be expressed as
 * a filter condition a request could leave out: they are set by the server from the app.
 */
export type RowScope = {
  /** Only records this person created (an app's "their own records" setting). */
  createdBy?: string | null;
  /** Search looks in these fields only, so it cannot probe fields the element does not show. */
  searchFieldIds?: string[];
};

function whereClause(
  open: OpenBase,
  ctx: CompileContext,
  input: Pick<QueryInput, "tableId" | "filter" | "extraFilter" | "search" | "ids" | "after"> &
    RowScope,
): Frag {
  const all = fieldsOf(open.schema, input.tableId);
  const fields = input.searchFieldIds
    ? all.filter((f) => input.searchFieldIds!.includes(f.id))
    : all;
  const parts: Frag[] = [];
  if (input.createdBy !== undefined && input.createdBy !== null)
    parts.push(compose(`r."_created_by" = %s`, p(input.createdBy)));
  const f1 = filterSql(ctx, input.filter);
  if (f1) parts.push(compose("(%s)", f1));
  const f2 = filterSql(ctx, input.extraFilter);
  if (f2) parts.push(compose("(%s)", f2));
  const s = input.search ? searchSql(ctx, fields, input.search) : null;
  if (s) parts.push(s);
  if (input.ids)
    parts.push(
      compose(`r."id" IN (SELECT value FROM json_each(%s))`, p(JSON.stringify(input.ids))),
    );
  if (input.after !== undefined && input.after !== null)
    parts.push(compose(`r."id" > %s`, p(input.after)));
  // Restricted records this viewer isn't added to never leave the database: not in a view,
  // a count, a group, a total, a search or a bulk edit (./restrictions.ts).
  const hidden = open.records?.hidden.get(input.tableId);
  if (hidden?.length)
    parts.push(
      compose(`r."id" NOT IN (SELECT value FROM json_each(%s))`, p(JSON.stringify(hidden))),
    );
  return parts.length ? compose("WHERE %s", join(parts, " AND ")) : frag("");
}

/** Marks the records that carry a restriction, for the lock in the grid and record panel. */
function markRestricted(open: OpenBase, tableId: string, records: RecordDTO[]): void {
  const rules = open.records?.rules.get(tableId);
  if (!rules?.size) return;
  for (const record of records) {
    const rule = rules.get(record.id);
    if (rule)
      record.restricted = {
        mode: rule.mode,
        member: !!open.userId && rule.members.includes(open.userId),
        people: rule.members.length,
      };
  }
}

function selectList(ctx: CompileContext, fields: BaseField[]): { frag: Frag; cols: BaseField[] } {
  const cols = fields.filter((f) => f.type !== "formula" && f.type !== "button");
  const parts: Frag[] = [
    frag(
      `r."id" AS "id", r."_created_at" AS "_c", r."_updated_at" AS "_u", r."_created_by" AS "_cb", r."_updated_by" AS "_ub"`,
    ),
  ];
  cols.forEach((f, i) => parts.push(compose(`%s AS "v${i}"`, valueExpr(ctx, f))));
  return { frag: join(parts, ", "), cols };
}

function rowToRecord(row: Record<string, unknown>, cols: BaseField[], all: BaseField[]): RecordDTO {
  const cells: Record<string, unknown> = {};
  cols.forEach((f, i) => {
    cells[f.id] = fromStorage(f, row[`v${i}`]);
  });
  const id = Number(row.id);
  if (all.some((f) => f.type === "formula")) applyFormulas(all, cells, id);
  return {
    id,
    createdAt: String(row._c ?? ""),
    updatedAt: String(row._u ?? ""),
    createdBy: (row._cb as string | null) ?? null,
    updatedBy: (row._ub as string | null) ?? null,
    cells,
  };
}

/** Lookup values for list-typed targets come back nested; flatten them for display. */
function normaliseLookups(open: OpenBase, records: RecordDTO[], fields: BaseField[]) {
  const lookups = fields.filter((f) => f.type === "lookup");
  if (!lookups.length) return;
  const byId = new Map(open.schema.fields.map((f) => [f.id, f]));
  for (const f of lookups) {
    const target = byId.get(f.config.fieldId ?? "");
    for (const r of records) {
      const raw = r.cells[f.id];
      if (!Array.isArray(raw)) continue;
      const out: unknown[] = [];
      for (const v of raw) {
        if (Array.isArray(v)) out.push(...v);
        else if (target && target.type === "checkbox") out.push(v === 1);
        else out.push(v);
      }
      r.cells[f.id] = out;
    }
  }
}

function fieldsForQuery(open: OpenBase, tableId: string, fieldIds?: string[]): BaseField[] {
  const all = fieldsOf(open.schema, tableId);
  if (!fieldIds?.length) return all;
  const wanted = new Set(fieldIds);
  // Formulas read every field by name, so a requested formula pulls in the whole row.
  if (all.some((f) => wanted.has(f.id) && f.type === "formula")) return all;
  const table = open.schema.tables.find((t) => t.id === tableId);
  if (table?.primaryFieldId) wanted.add(table.primaryFieldId);
  return all.filter((f) => wanted.has(f.id));
}

export async function queryRecords(open: OpenBase, input: QueryInput): Promise<QueryResult> {
  const ctx = compileContext(open);
  const t = open.store.table(tableName(input.tableId));
  const where = whereClause(open, ctx, input);
  const limit = Math.max(0, Math.min(input.limit ?? 100, 1000));
  const offset = Math.max(0, input.offset ?? 0);
  const groupField = input.groupBy ? ctx.fields.get(input.groupBy.fieldId) : null;
  const groupOrder =
    groupField && groupField.tableId === input.tableId
      ? groupOrderExpr(ctx, groupField, input.groupBy!.dir)
      : null;
  const keyset = input.after !== undefined && input.after !== null;
  const order = orderSql(ctx, input.sorts ?? [], groupOrder, keyset ? "id" : "rows");
  const fields = fieldsForQuery(open, input.tableId, input.fieldIds);

  const statements: Frag[] = [];
  if (input.idsOnly) {
    statements.push(
      compose(
        `SELECT r."id" AS "id" FROM ${t} r %s ORDER BY %s LIMIT %s OFFSET %s`,
        where,
        order,
        p(limit),
        p(offset),
      ),
    );
  } else {
    const select = selectList(ctx, fields);
    statements.push(
      compose(
        `SELECT %s FROM ${t} r %s ORDER BY %s LIMIT %s OFFSET %s`,
        select.frag,
        where,
        order,
        p(limit),
        p(offset),
      ),
    );
  }
  const wantTotal = input.withTotal ?? offset === 0;
  if (wantTotal) statements.push(compose(`SELECT COUNT(*) AS n FROM ${t} r %s`, where));
  const groupSummaries: string[] = [];
  if (groupField && groupOrder && (input.withGroups ?? offset === 0)) {
    const key = groupKeyExpr(ctx, groupField);
    const columns: Frag[] = [compose("%s AS k", key), frag("COUNT(*) AS n")];
    for (const [fieldId, fn] of Object.entries(input.groupAggregates ?? {}).slice(0, 30)) {
      const field = ctx.fields.get(fieldId);
      if (!field || field.tableId !== input.tableId || fn === "none" || fn === "count") continue;
      const e = aggregateSql(ctx, field, fn);
      if (!e) continue;
      columns.push(compose(`%s AS "a${groupSummaries.length}"`, e));
      groupSummaries.push(fieldId);
    }
    statements.push(
      compose(
        `SELECT %s FROM ${t} r %s GROUP BY 1 ORDER BY %s LIMIT 1000`,
        join(columns, ", "),
        where,
        groupOrder,
      ),
    );
  }
  for (const s of statements)
    if (s.params.length > MAX_PARAMS) throw badRequest("This filter is too complex");
  const results = await open.store.batch(
    statements.map((s) => ({ sql: s.text, params: s.params })),
  );
  const rows = results[0] ?? [];
  let next = 1;
  const total = wantTotal ? Number(results[next++]?.[0]?.n ?? 0) : -1;
  const groups: GroupInfo[] | undefined =
    groupField && groupOrder && (input.withGroups ?? offset === 0)
      ? (results[next] ?? []).map((g) => {
          const info: GroupInfo = { key: g.k ?? null, count: Number(g.n) };
          if (groupSummaries.length) {
            info.values = {};
            groupSummaries.forEach((fieldId, i) => {
              const v = g[`a${i}`];
              info.values![fieldId] =
                v === null || v === undefined ? null : typeof v === "number" ? v : String(v);
            });
          }
          return info;
        })
      : undefined;

  if (input.idsOnly)
    return {
      records: rows.map((r) => ({
        id: Number(r.id),
        createdAt: "",
        updatedAt: "",
        createdBy: null,
        updatedBy: null,
        cells: {},
      })),
      total,
      offset,
      groups,
    };
  const cols = fields.filter((f) => f.type !== "formula" && f.type !== "button");
  const allFields = fieldsOf(open.schema, input.tableId);
  const records = rows.map((r) =>
    rowToRecord(r, cols, fields.length === allFields.length ? allFields : fields),
  );
  normaliseLookups(open, records, fields);
  markRestricted(open, input.tableId, records);
  const last = records[records.length - 1];
  return {
    records,
    total,
    offset,
    groups,
    nextCursor: records.length === limit && last ? last.id : null,
  };
}

export async function getRecords(
  open: OpenBase,
  tableId: string,
  ids: number[],
): Promise<RecordDTO[]> {
  if (!ids.length) return [];
  const out: RecordDTO[] = [];
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const res = await queryRecords(open, {
      tableId,
      ids: chunk,
      limit: chunk.length,
      withTotal: false,
      withGroups: false,
    });
    out.push(...res.records);
  }
  return out;
}

export async function aggregateRecords(
  open: OpenBase,
  input: {
    tableId: string;
    filter?: FilterGroup | null;
    extraFilter?: FilterGroup | null;
    search?: string;
    aggregates: Record<string, AggregateFn>;
  } & RowScope,
): Promise<{ total: number; values: Record<string, number | string | null> }> {
  const ctx = compileContext(open);
  const t = open.store.table(tableName(input.tableId));
  const where = whereClause(open, ctx, input);
  const parts: Frag[] = [frag("COUNT(*) AS n")];
  const keys: string[] = [];
  for (const [fieldId, fn] of Object.entries(input.aggregates).slice(0, 60)) {
    const field = ctx.fields.get(fieldId);
    if (!field || field.tableId !== input.tableId || fn === "none" || fn === "count") continue;
    const e = aggregateSql(ctx, field, fn);
    if (!e) continue;
    parts.push(compose(`%s AS "a${keys.length}"`, e));
    keys.push(fieldId);
  }
  const sql = compose(`SELECT %s FROM ${t} r %s`, join(parts, ", "), where);
  const row = (await open.store.first<Record<string, unknown>>(sql.text, sql.params)) ?? {};
  const values: Record<string, number | string | null> = {};
  keys.forEach((k, i) => {
    const v = row[`a${i}`];
    values[k] = v === null || v === undefined ? null : typeof v === "number" ? v : String(v);
  });
  return { total: Number(row.n ?? 0), values };
}

export type ChartPoint = { key: unknown; value: number; count: number };

/** Periods a time series returns at most: 20 years of weeks. */
const MAX_SERIES_POINTS = 1040;

/** Group-by aggregation for charts and KPIs in interfaces. */
export async function groupAggregate(
  open: OpenBase,
  input: {
    tableId: string;
    filter?: FilterGroup | null;
    extraFilter?: FilterGroup | null;
    groupFieldId: string | null;
    fn: "count" | "sum" | "avg" | "min" | "max";
    valueFieldId?: string | null;
    limit?: number;
    /** Group a date field by period instead of by exact date: a time series. */
    bucket?: DateBucket | null;
    /** With `bucket`: each point is the running total up to that period. */
    cumulative?: boolean;
  } & RowScope,
): Promise<ChartPoint[]> {
  const ctx = compileContext(open);
  const t = open.store.table(tableName(input.tableId));
  const where = whereClause(open, ctx, input);
  const valueField = input.valueFieldId ? ctx.fields.get(input.valueFieldId) : null;
  const value =
    input.fn === "count" || !valueField
      ? frag("COUNT(*)")
      : compose(
          `${{ sum: "TOTAL", avg: "AVG", min: "MIN", max: "MAX" }[input.fn]}(%s)`,
          valueExpr(ctx, valueField),
        );
  const groupField = input.groupFieldId ? ctx.fields.get(input.groupFieldId) : null;
  if (!groupField || groupField.tableId !== input.tableId) {
    const sql = compose(`SELECT %s AS v, COUNT(*) AS n FROM ${t} r %s`, value, where);
    const row = await open.store.first<{ v: number; n: number }>(sql.text, sql.params);
    return [{ key: null, value: Number(row?.v ?? 0), count: Number(row?.n ?? 0) }];
  }
  if (groupField.type === "multi_select" || groupField.type === "user") {
    // Each option counts once per record that has it.
    const e = valueExpr(ctx, groupField);
    const sql = compose(
      `SELECT m.value AS k, %s AS v, COUNT(*) AS n FROM ${t} r JOIN json_each(CASE WHEN json_valid(%s) THEN %s ELSE '[]' END) m %s GROUP BY m.value ORDER BY v DESC LIMIT %s`,
      value,
      e,
      e,
      where,
      p(Math.min(input.limit ?? 50, 200)),
    );
    const rows = await open.store.all<{ k: unknown; v: number; n: number }>(sql.text, sql.params);
    return rows.map((r) => ({ key: r.k, value: Number(r.v ?? 0), count: Number(r.n) }));
  }
  if (input.bucket && operatorKind(groupField) === "date") {
    const d = valueExpr(ctx, groupField);
    const period = {
      day: "substr(%s, 1, 10)",
      // A week is named by its Monday: forward to Sunday, then back six days.
      week: "date(substr(%s, 1, 10), 'weekday 0', '-6 days')",
      month: "substr(%s, 1, 7)",
      quarter: "substr(%s, 1, 4) || '-Q' || ((CAST(substr(%s, 6, 2) AS INTEGER) + 2) / 3)",
      year: "substr(%s, 1, 4)",
    }[input.bucket];
    const key = compose(period, ...Array.from({ length: period.split("%s").length - 1 }, () => d));
    const dated = compose("%s IS NOT NULL AND %s <> ''", d, d);
    const scoped = where.text ? compose("%s AND %s", where, dated) : compose("WHERE %s", dated);
    // The newest periods are the ones kept when there are more than fit.
    const sql = compose(
      `SELECT %s AS k, %s AS v, COUNT(*) AS n FROM ${t} r %s GROUP BY 1 HAVING k IS NOT NULL ORDER BY 1 DESC LIMIT ${MAX_SERIES_POINTS}`,
      key,
      value,
      scoped,
    );
    const rows = await open.store.all<{ k: string; v: number; n: number }>(sql.text, sql.params);
    const additive = input.fn === "count" || input.fn === "sum";
    return completeSeries(
      rows.map((r) => ({ key: String(r.k), value: Number(r.v ?? 0), count: Number(r.n) })),
      input.bucket,
      // Only counts and sums have a meaningful zero for an empty period, or a running total.
      { fill: additive, cumulative: additive && !!input.cumulative, max: MAX_SERIES_POINTS },
    );
  }
  const key = groupKeyExpr(ctx, groupField);
  const sql = compose(
    `SELECT %s AS k, %s AS v, COUNT(*) AS n FROM ${t} r %s GROUP BY 1 ORDER BY %s LIMIT %s`,
    key,
    value,
    where,
    groupOrderExpr(ctx, groupField, "asc"),
    p(Math.min(input.limit ?? 50, 200)),
  );
  const rows = await open.store.all<{ k: unknown; v: number; n: number }>(sql.text, sql.params);
  return rows.map((r) => ({ key: r.k ?? null, value: Number(r.v ?? 0), count: Number(r.n) }));
}

// ---------------------------------------------------------------- writes

export type WriteContext = { actorId: string | null; now?: string };

type LinkWrite = { field: BaseField; ids: number[] };

function splitCells(
  open: OpenBase,
  tableId: string,
  cells: Record<string, unknown>,
): { columns: [BaseField, string | number | null][]; links: LinkWrite[] } {
  const columns: [BaseField, string | number | null][] = [];
  const links: LinkWrite[] = [];
  for (const [fieldId, value] of Object.entries(cells ?? {})) {
    const field = open.schema.fields.find((f) => f.id === fieldId && f.tableId === tableId);
    if (!field) throw badRequest(`Unknown field ${fieldId}`);
    if (field.type === "link") {
      const list = (
        Array.isArray(value) ? value : value === null || value === undefined ? [] : [value]
      )
        .map((v) =>
          typeof v === "object" && v !== null ? Number((v as { id: unknown }).id) : Number(v),
        )
        .filter((n) => Number.isInteger(n) && n > 0);
      links.push({ field, ids: [...new Set(list)].slice(0, 1000) });
      continue;
    }
    if (!STORED_TYPES.has(field.type))
      throw badRequest(`${field.name} is computed and cannot be set`);
    try {
      columns.push([field, coerceForStorage(field, value)]);
    } catch (error) {
      if (error instanceof ValueError) throw badRequest(error.message, { fieldId: field.id });
      throw error;
    }
  }
  return { columns, links };
}

function linkStatements(open: OpenBase, recordId: number, link: LinkWrite): Statement[] {
  const owner = link.field.config.junction ?? link.field.id;
  const j = open.store.table(junctionName(owner));
  const mine = link.field.config.side === "b" ? "b" : "a";
  const other = mine === "a" ? "b" : "a";
  const target = open.store.table(tableName(link.field.config.tableId!));
  return [
    { sql: `DELETE FROM ${j} WHERE "${mine}" = ?`, params: [recordId] },
    ...(link.ids.length
      ? [
          {
            sql: `INSERT OR IGNORE INTO ${j} ("${mine}", "${other}") SELECT ?, t."id" FROM ${target} t WHERE t."id" IN (SELECT value FROM json_each(?))`,
            params: [recordId, JSON.stringify(link.ids)],
          },
        ]
      : []),
  ];
}

function fileStatements(
  open: OpenBase,
  tableId: string,
  recordId: number,
  columns: [BaseField, unknown][],
): Statement[] {
  const ids: string[] = [];
  for (const [field, value] of columns)
    if (field.type === "attachment" && typeof value === "string")
      for (const a of JSON.parse(value) as { id: string }[]) ids.push(a.id);
  if (!ids.length) return [];
  return [
    {
      sql: `INSERT OR IGNORE INTO ${open.store.table("_files")} (file_id, table_id, record_id) SELECT value, ?, ? FROM json_each(?)`,
      params: [tableId, recordId, JSON.stringify(ids)],
    },
  ];
}

export const SYSTEM_PARAMS = 4;

/**
 * Inserts records. Rows without links go in multi-row INSERTs sized to D1's 100-parameter
 * limit; rows with links are inserted one by one so their new ids can be linked.
 */
export async function createRecords(
  open: OpenBase,
  tableId: string,
  rows: Record<string, unknown>[],
  write: WriteContext,
): Promise<number[]> {
  if (!rows.length) return [];
  const t = open.store.table(tableName(tableId));
  const at = write.now ?? nowIso();
  const prepared = rows.map((cells) => splitCells(open, tableId, cells));
  const ids: number[] = [];

  // Insert in source order: consecutive rows with the same column set share one INSERT, so ids
  // (and the default row order) follow the order given. Links are added once the ids exist.
  const order: number[] = [];
  const statements: Statement[] = [];
  const runs: { r: (typeof prepared)[number]; i: number }[][] = [];
  let runKey = "";
  prepared.forEach((r, i) => {
    const key = r.columns.map(([f]) => f.id).join(",");
    const last = runs[runs.length - 1];
    if (last && key === runKey) last.push({ r, i });
    else runs.push([{ r, i }]);
    runKey = key;
  });
  for (const items of runs) {
    const cols = items[0]!.r.columns.map(([f]) => quoteColumn(columnName(f.id)));
    const perRow = cols.length + SYSTEM_PARAMS;
    if (perRow > MAX_PARAMS) throw badRequest("Too many fields in one record");
    const rowsPerStatement = Math.max(1, Math.floor(MAX_PARAMS / perRow));
    for (let i = 0; i < items.length; i += rowsPerStatement) {
      const chunk = items.slice(i, i + rowsPerStatement);
      const values = chunk.map(() => `(${new Array(perRow).fill("?").join(", ")})`).join(", ");
      const params = chunk.flatMap(({ r }) => [
        ...r.columns.map(([, v]) => v),
        at,
        at,
        write.actorId,
        write.actorId,
      ]);
      statements.push({
        sql: `INSERT INTO ${t} (${[...cols, `"_created_at"`, `"_updated_at"`, `"_created_by"`, `"_updated_by"`].join(", ")}) VALUES ${values} RETURNING "id"`,
        params,
      });
      order.push(...chunk.map(({ i: idx }) => idx));
    }
  }
  const results = await open.store.batch(statements);
  const idByIndex = new Map<number, number>();
  let cursor = 0;
  for (const res of results) for (const row of res) idByIndex.set(order[cursor++]!, Number(row.id));

  const followUps: Statement[] = [];
  prepared.forEach((r, i) => {
    const id = idByIndex.get(i);
    if (id === undefined) return;
    for (const link of r.links) followUps.push(...linkStatements(open, id, link));
    followUps.push(...fileStatements(open, tableId, id, r.columns));
  });
  if (followUps.length) await open.store.batch(followUps);
  for (let i = 0; i < rows.length; i++) {
    const id = idByIndex.get(i);
    if (id !== undefined) ids.push(id);
  }
  return ids;
}

/** Statements that set the given cells on one record. */
function updateStatements(
  open: OpenBase,
  tableId: string,
  recordId: number,
  cells: Record<string, unknown>,
  write: WriteContext,
): { statements: Statement[]; fieldIds: string[] } {
  const t = open.store.table(tableName(tableId));
  const { columns, links } = splitCells(open, tableId, cells);
  const at = write.now ?? nowIso();
  const statements: Statement[] = [];
  const perStatement = MAX_PARAMS - 4;
  for (let i = 0; i < Math.max(columns.length, 1); i += perStatement) {
    const chunk = columns.slice(i, i + perStatement);
    const sets = [
      ...chunk.map(([f]) => `${quoteColumn(columnName(f.id))} = ?`),
      `"_updated_at" = ?`,
      `"_updated_by" = ?`,
    ];
    statements.push({
      sql: `UPDATE ${t} SET ${sets.join(", ")} WHERE "id" = ?`,
      params: [...chunk.map(([, v]) => v), at, write.actorId, recordId],
    });
  }
  for (const link of links) statements.push(...linkStatements(open, recordId, link));
  statements.push(...fileStatements(open, tableId, recordId, columns));
  return { statements, fieldIds: [...columns.map(([f]) => f.id), ...links.map((l) => l.field.id)] };
}

export async function updateRecords(
  open: OpenBase,
  tableId: string,
  updates: { id: number; cells: Record<string, unknown> }[],
  write: WriteContext,
): Promise<{ ids: number[]; fieldIds: string[] }> {
  if (open.records)
    requireWritable(
      open.records,
      tableId,
      updates.map((u) => u.id),
    );
  const statements: Statement[] = [];
  const fieldIds = new Set<string>();
  for (const u of updates) {
    if (!Number.isInteger(u.id) || u.id <= 0) throw badRequest("Invalid record id");
    const built = updateStatements(open, tableId, u.id, u.cells, write);
    statements.push(...built.statements);
    for (const id of built.fieldIds) fieldIds.add(id);
  }
  if (statements.length) await open.store.batch(statements);
  return { ids: updates.map((u) => u.id), fieldIds: [...fieldIds] };
}

/** Sets the same cells on every record a filter (and/or id list) selects, in one statement. */
export async function updateWhere(
  open: OpenBase,
  input: {
    tableId: string;
    filter?: FilterGroup | null;
    search?: string;
    ids?: number[];
    exceptIds?: number[];
  },
  cells: Record<string, unknown>,
  write: WriteContext,
): Promise<number> {
  const { columns, links } = splitCells(open, input.tableId, cells);
  if (links.length) throw badRequest("Links can only be set on selected records");
  if (!columns.length) return 0;
  const ctx = compileContext(open);
  const t = open.store.table(tableName(input.tableId));
  const where = selectionWhere(open, ctx, input);
  const at = write.now ?? nowIso();
  const sets = [
    ...columns.map(([f]) => `${quoteColumn(columnName(f.id))} = ?`),
    `"_updated_at" = ?`,
    `"_updated_by" = ?`,
  ];
  const sql = compose(
    `UPDATE ${t} SET ${sets.join(", ")} WHERE "id" IN (SELECT r."id" FROM ${t} r %s)`,
    where,
  );
  const params = [...columns.map(([, v]) => v), at, write.actorId, ...sql.params];
  if (params.length > MAX_PARAMS) throw badRequest("Too many fields in one bulk edit");
  const res = await open.store.run(sql.text, params);
  return res.changes;
}

function selectionWhere(
  open: OpenBase,
  ctx: CompileContext,
  input: {
    tableId: string;
    filter?: FilterGroup | null;
    search?: string;
    ids?: number[];
    exceptIds?: number[];
  },
): Frag {
  const base = whereClause(open, ctx, {
    tableId: input.tableId,
    filter: input.filter,
    search: input.search,
    ids: input.ids,
  });
  // A selection is what gets bulk-edited or deleted: protected records stay out of it too.
  const excluded = [...(input.exceptIds ?? []), ...(open.records?.locked.get(input.tableId) ?? [])];
  if (!excluded.length) return base;
  const except = compose(
    `r."id" NOT IN (SELECT value FROM json_each(%s))`,
    p(JSON.stringify(excluded)),
  );
  return base.text ? compose("%s AND %s", base, except) : compose("WHERE %s", except);
}

/** Ids a selection refers to (capped), for automations and audit of bulk writes. */
export async function selectionIds(
  open: OpenBase,
  input: {
    tableId: string;
    filter?: FilterGroup | null;
    search?: string;
    ids?: number[];
    exceptIds?: number[];
  },
  cap = 5000,
): Promise<number[]> {
  const ctx = compileContext(open);
  const t = open.store.table(tableName(input.tableId));
  const sql = compose(
    `SELECT r."id" AS id FROM ${t} r %s ORDER BY r."id" LIMIT ${cap}`,
    selectionWhere(open, ctx, input),
  );
  return (await open.store.all<{ id: number }>(sql.text, sql.params)).map((r) => Number(r.id));
}

export async function deleteWhere(
  open: OpenBase,
  input: {
    tableId: string;
    filter?: FilterGroup | null;
    search?: string;
    ids?: number[];
    exceptIds?: number[];
  },
): Promise<number> {
  const ctx = compileContext(open);
  const t = open.store.table(tableName(input.tableId));
  const where = selectionWhere(open, ctx, input);
  const subquery = compose(`SELECT r."id" FROM ${t} r %s`, where);
  const statements: Statement[] = [];
  for (const f of fieldsOf(open.schema, input.tableId)) {
    if (f.type !== "link") continue;
    const owner = f.config.junction ?? f.id;
    const mine = f.config.side === "b" ? "b" : "a";
    statements.push({
      sql: `DELETE FROM ${open.store.table(junctionName(owner))} WHERE "${mine}" IN (${subquery.text})`,
      params: subquery.params,
    });
  }
  statements.push({
    sql: `DELETE FROM ${open.store.table("_files")} WHERE table_id = ? AND record_id IN (${subquery.text})`,
    params: [input.tableId, ...subquery.params],
  });
  statements.push({
    sql: `DELETE FROM ${t} WHERE "id" IN (${subquery.text})`,
    params: subquery.params,
  });
  const before = await open.store.first<{ n: number }>(
    `SELECT COUNT(*) AS n FROM ${t} r ${where.text}`,
    where.params,
  );
  await open.store.batch(statements);
  return Number(before?.n ?? 0);
}

/** Restores deleted records with their original ids (undo). */
export async function restoreRecords(
  open: OpenBase,
  tableId: string,
  records: RecordDTO[],
  write: WriteContext,
): Promise<void> {
  const t = open.store.table(tableName(tableId));
  for (const r of records.slice(0, 1000)) {
    const stored = Object.fromEntries(
      Object.entries(r.cells).filter(([id]) => {
        const f = open.schema.fields.find((x) => x.id === id && x.tableId === tableId);
        return f && (STORED_TYPES.has(f.type) || f.type === "link");
      }),
    );
    const { columns, links } = splitCells(open, tableId, stored);
    const cols = columns.map(([f]) => quoteColumn(columnName(f.id)));
    await open.store.run(
      `INSERT OR REPLACE INTO ${t} ("id", ${[...cols, `"_created_at"`, `"_updated_at"`, `"_created_by"`, `"_updated_by"`].join(", ")}) VALUES (${new Array(cols.length + 5).fill("?").join(", ")})`,
      [
        r.id,
        ...columns.map(([, v]) => v),
        r.createdAt || nowIso(),
        nowIso(),
        r.createdBy,
        write.actorId,
      ],
    );
    const follow = links.flatMap((l) => linkStatements(open, r.id, l));
    if (follow.length) await open.store.batch(follow);
  }
}

export { alias, valueExpr };

/**
 * Moves records to sit just before `beforeId` in the table's own order (or to the end). Only
 * the moved records are written: each gets a position between its new neighbours.
 */
export async function reorderRecords(
  open: OpenBase,
  tableId: string,
  ids: number[],
  beforeId: number | null,
): Promise<void> {
  const moving = [...new Set(ids)].filter((id) => id !== beforeId);
  if (!moving.length) return;
  const t = open.store.table(tableName(tableId));
  const pos = `coalesce("_pos", "id")`;
  const others = JSON.stringify(moving);
  let low: number;
  let high: number | null = null;
  if (beforeId !== null) {
    const target = await open.store.first<{ p: number }>(
      `SELECT ${pos} AS p FROM ${t} WHERE "id" = ?`,
      [beforeId],
    );
    if (!target) throw notFound("Record not found");
    high = Number(target.p);
    const above = await open.store.first<{ p: number | null }>(
      `SELECT MAX(${pos}) AS p FROM ${t} WHERE ${pos} < ? AND "id" NOT IN (SELECT value FROM json_each(?))`,
      [high, others],
    );
    low = above?.p === null || above?.p === undefined ? high - 1 : Number(above.p);
  } else {
    const last = await open.store.first<{ p: number | null }>(
      `SELECT MAX(${pos}) AS p FROM ${t} WHERE "id" NOT IN (SELECT value FROM json_each(?))`,
      [others],
    );
    low = Number(last?.p ?? 0);
  }
  const step = high === null ? 1 : (high - low) / (moving.length + 1);
  // Midpoints of doubles run out after some fifty moves into the same gap. Rather than hand
  // two records the same place, the whole table is renumbered once and the move retried.
  if (high !== null && !(low + step > low && low + step < high)) {
    await open.store.run(
      `UPDATE ${t} SET "_pos" = (SELECT n FROM (SELECT "id" AS i, ROW_NUMBER() OVER (ORDER BY ${pos}, "id") AS n FROM ${t}) WHERE i = ${t}."id")`,
    );
    return reorderRecords(open, tableId, ids, beforeId);
  }
  await open.store.batch(
    moving.map((id, i) => ({
      sql: `UPDATE ${t} SET "_pos" = ? WHERE "id" = ?`,
      params: [low + step * (i + 1), id],
    })),
  );
}
