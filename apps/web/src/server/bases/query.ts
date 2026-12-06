import { isGroup } from "@/bases/filter-eval";
import {
  type Assignment,
  type BaseFillSpec,
  type BaseQuerySpec,
  type FillChange,
  type FillStep,
  type MatchCondition,
  type QueryCounts,
  type QueryPage,
  type QueryRow,
  checkFillSpec,
  checkQuerySpec,
} from "@/bases/query";
import type { BaseField, FilterGroup, RecordDTO, SelectOption } from "@/bases/types";
import { NUMBER_TYPES } from "@/bases/types";
import { isEmptyValue, parseText, valueToText } from "@/bases/values";
import { badRequest } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { workspaceMembers } from "./automations/people";
import { tableName } from "./ident";
import { updateAndEmit } from "./mutations";
import { compileContext, getRecords } from "./records";
import { type OpenBase, bumpBaseRevision } from "./registry";
import { invalidateSchema, loadSchema } from "./schema";
import {
  type CompileContext,
  type Frag,
  compose,
  filterSql,
  frag,
  join,
  orderSql,
  p,
  textExpr,
  valueExpr,
} from "./sql";
import { MAX_PARAMS } from "./store";
import { nextOptionColor } from "./structure";

/** Records a fill looks at per request; each step is one bounded read and one batched write. */
export const FILL_CHUNK = 300;
const SAMPLE_SIZE = 20;
const MAX_OPTIONS = 500;

/** Drops conditions on fields the table does not have, so a stale filter cannot break the SQL. */
function pruneFilter(
  filter: FilterGroup | null | undefined,
  tableId: string,
  fields: Map<string, BaseField>,
): FilterGroup | null {
  if (!filter?.conditions) return null;
  const conditions = filter.conditions
    .map((c) => (isGroup(c) ? pruneFilter(c, tableId, fields) : c))
    .filter((c): c is NonNullable<typeof c> => {
      if (!c) return false;
      if (isGroup(c)) return c.conditions.length > 0;
      return fields.get(c.fieldId)?.tableId === tableId;
    });
  return { op: filter.op, conditions };
}

/** One side's key for a match condition, normalised so both sides compare with `=`. */
function keyExpr(ctx: CompileContext, field: BaseField, mode: MatchCondition["mode"]): Frag {
  if (mode === "number") {
    if (NUMBER_TYPES.has(field.type)) return compose("CAST(%s AS REAL)", valueExpr(ctx, field));
    const text = textExpr(ctx, field);
    // Text only counts as a number when it is nothing but digits, a sign and a point.
    return compose(
      "(CASE WHEN trim(%s) <> '' AND trim(%s) NOT GLOB '*[^0-9.+-]*' THEN CAST(%s AS REAL) END)",
      text,
      text,
      text,
    );
  }
  const text = textExpr(ctx, field);
  if (mode === "equals") return compose("CAST(%s AS TEXT)", text);
  if (mode === "trimmed") return compose("trim(CAST(%s AS TEXT))", text);
  return compose("lower(trim(CAST(%s AS TEXT)))", text);
}

type Window = { after?: number | null; limit?: number };

/**
 * The common table expressions every query shares:
 *   L  the queried table's records in scope, with their match keys
 *   R  the matched table's records in scope, with theirs
 *   M  one row per L record: the first matching R record (lowest id) and how many matched
 * Each side is compiled in its own scope, where the row alias is the one the field compiler
 * expects, and the join runs over plain key columns, which SQLite indexes on the fly.
 */
function matchCtes(open: OpenBase, spec: BaseQuerySpec, window: Window = {}): Frag {
  const ctx = compileContext(open);
  const left = open.store.table(tableName(spec.tableId));
  const where: Frag[] = [];
  const leftFilter = filterSql(ctx, pruneFilter(spec.filter, spec.tableId, ctx.fields));
  if (leftFilter) where.push(compose("(%s)", leftFilter));
  if (window.after !== undefined && window.after !== null)
    where.push(compose(`r."id" > %s`, p(window.after)));
  const whereL = where.length ? compose(" WHERE %s", join(where, " AND ")) : frag("");
  const limitL =
    window.limit !== undefined ? compose(` ORDER BY r."id" LIMIT %s`, p(window.limit)) : frag("");

  if (!spec.match)
    return compose(
      `WITH M AS MATERIALIZED (SELECT r."id" AS lid, NULL AS mid, 0 AS n FROM ${left} r%s%s)`,
      whereL,
      limitL,
    );

  const right = open.store.table(tableName(spec.match.tableId));
  const conditions = spec.match.on.slice(0, 3);
  const leftKeys = conditions.map((c, i) =>
    compose(`%s AS "k${i}"`, keyExpr(ctx, ctx.fields.get(c.left)!, c.mode)),
  );
  const rightKeys = conditions.map((c, i) =>
    compose(`%s AS "k${i}"`, keyExpr(ctx, ctx.fields.get(c.right)!, c.mode)),
  );
  const rightFilter = filterSql(
    ctx,
    pruneFilter(spec.match.filter, spec.match.tableId, ctx.fields),
  );
  const whereR = rightFilter ? compose(" WHERE (%s)", rightFilter) : frag("");
  // An empty key never matches anything, on either side.
  const on = conditions
    .map((c, i) =>
      c.mode === "contains"
        ? `L."k${i}" <> '' AND R."k${i}" <> '' AND instr(L."k${i}", R."k${i}") > 0`
        : c.mode === "number"
          ? `R."k${i}" = L."k${i}"`
          : `R."k${i}" = L."k${i}" AND L."k${i}" <> ''`,
    )
    .join(" AND ");
  return compose(
    `WITH L AS MATERIALIZED (SELECT r."id" AS id, %s FROM ${left} r%s%s), R AS MATERIALIZED (SELECT r."id" AS id, %s FROM ${right} r%s), M AS MATERIALIZED (SELECT L.id AS lid, MIN(R.id) AS mid, COUNT(R.id) AS n FROM L LEFT JOIN R ON ${on} GROUP BY L.id)`,
    join(leftKeys, ", "),
    whereL,
    limitL,
    join(rightKeys, ", "),
    whereR,
  );
}

const KEEP_SQL = {
  all: "",
  matched: "M.mid IS NOT NULL",
  unmatched: "M.mid IS NULL",
  several: "M.n > 1",
} as const;

function guard(statement: Frag): { sql: string; params: unknown[] } {
  if (statement.params.length > MAX_PARAMS) throw badRequest("This query is too complex");
  return { sql: statement.text, params: statement.params };
}

function requireValid(problem: string | null) {
  if (problem) throw badRequest(problem);
}

/** Runs a Find query: one page of records with their match, and counts over the whole scope. */
export async function runBaseQuery(
  open: OpenBase,
  spec: BaseQuerySpec,
  page: { offset?: number; limit?: number } = {},
): Promise<QueryPage> {
  requireValid(checkQuerySpec(spec, open.schema.tables, open.schema.fields));
  const ctx = compileContext(open);
  const limit = Math.max(1, Math.min(page.limit ?? 100, 500));
  const offset = Math.max(0, page.offset ?? 0);
  const left = open.store.table(tableName(spec.tableId));
  const ctes = matchCtes(open, spec);
  const keep = KEEP_SQL[spec.keep ?? "all"];
  const sorts = (spec.sorts ?? []).filter(
    (s) => ctx.fields.get(s.fieldId)?.tableId === spec.tableId,
  );
  const select = compose(
    `%s SELECT M.lid AS lid, M.mid AS mid, M.n AS n FROM M JOIN ${left} r ON r."id" = M.lid${keep ? ` WHERE ${keep}` : ""} ORDER BY %s LIMIT %s OFFSET %s`,
    ctes,
    orderSql(ctx, sorts),
    p(limit),
    p(offset),
  );
  const count = compose(
    "%s SELECT COUNT(*) AS total, COALESCE(SUM(M.mid IS NOT NULL), 0) AS matched, COALESCE(SUM(M.n > 1), 0) AS several FROM M",
    ctes,
  );
  const [found = [], counted = []] = await open.store.batch([guard(select), guard(count)]);
  const counts: QueryCounts = {
    total: Number(counted[0]?.total ?? 0),
    matched: Number(counted[0]?.matched ?? 0),
    several: Number(counted[0]?.several ?? 0),
  };
  const pairs = found.map((r) => ({
    lid: Number(r.lid),
    mid: r.mid === null || r.mid === undefined ? null : Number(r.mid),
    n: Number(r.n ?? 0),
  }));
  const records = byId(
    await getRecords(
      open,
      spec.tableId,
      pairs.map((x) => x.lid),
    ),
  );
  const matchIds = [...new Set(pairs.map((x) => x.mid).filter((id): id is number => id !== null))];
  const matches = spec.match ? byId(await getRecords(open, spec.match.tableId, matchIds)) : null;
  const rows: QueryRow[] = [];
  for (const pair of pairs) {
    const record = records.get(pair.lid);
    if (!record) continue;
    const match = pair.mid !== null ? matches?.get(pair.mid) : undefined;
    rows.push({
      id: record.id,
      cells: record.cells,
      matches: pair.n,
      match: match ? { id: match.id, cells: match.cells } : null,
    });
  }
  return { rows, counts, offset };
}

const byId = (records: RecordDTO[]) => new Map(records.map((r) => [r.id, r]));

const same = (a: unknown, b: unknown) =>
  (isEmptyValue(a) && isEmptyValue(b)) || JSON.stringify(a) === JSON.stringify(b);

/** Link cells read back as `{ id, label }`; writes and comparisons use the ids. */
const linkIds = (value: unknown): number[] =>
  Array.isArray(value)
    ? value.map((v) => Number((v as { id?: unknown })?.id ?? v)).filter(Number.isInteger)
    : [];

type Conversion = {
  addOption: (field: BaseField, name: string) => SelectOption | null;
  user: (text: string) => string | null;
  userName: (id: string) => string;
};

/**
 * A value of `source` as a value of `target`. Values cross fields by meaning: the same type
 * passes through, anything else goes by its text, so select options map by name (unknown
 * names become new options), numbers and dates are parsed, and people resolve by name.
 * `undefined` means the value cannot be written to that kind of field.
 */
function convert(
  source: BaseField,
  value: unknown,
  target: BaseField,
  how: Conversion,
): { value: unknown; failed?: boolean } | undefined {
  if (isEmptyValue(value)) return { value: target.type === "checkbox" ? false : null };
  const selects = target.type === "single_select" || target.type === "multi_select";
  if (source.id === target.id) return { value };
  if (source.type === target.type && !selects) return { value };
  if (target.type === "user" && (source.type === "created_by" || source.type === "modified_by"))
    return { value: [String(value)] };
  const text = valueToText(source, value, { userName: how.userName });
  const parsed = parseText(target, text, { addOption: how.addOption, user: how.user });
  if (parsed === undefined) return undefined;
  const lost =
    text.trim() !== "" &&
    target.type !== "checkbox" &&
    (parsed === null || (Array.isArray(parsed) && parsed.length === 0));
  return lost ? { value: null, failed: true } : { value: parsed };
}

/**
 * Runs (or previews) one step of a Fill: the next chunk of records in id order after
 * `cursor`. The preview and the write share every line up to the write itself, so what the
 * preview shows is what a run does.
 */
export async function stepBaseFill(
  open: OpenBase,
  spec: BaseFillSpec,
  options: { cursor?: number | null; dryRun?: boolean } = {},
): Promise<FillStep> {
  requireValid(checkFillSpec(spec, open.schema.tables, open.schema.fields));
  const ctes = matchCtes(open, spec, { after: options.cursor ?? null, limit: FILL_CHUNK });
  const pairs = (
    await open.store.all<{ lid: number; mid: number | null; n: number }>(
      ...statement(
        compose("%s SELECT M.lid AS lid, M.mid AS mid, M.n AS n FROM M ORDER BY M.lid", ctes),
      ),
    )
  ).map((r) => ({
    lid: Number(r.lid),
    mid: r.mid === null || r.mid === undefined ? null : Number(r.mid),
    n: Number(r.n ?? 0),
  }));

  const fieldById = new Map(open.schema.fields.map((f) => [f.id, f]));
  // Select fields are copied so options added on the way exist for the rest of the step.
  const working = new Map<string, BaseField>();
  const optionsAdded = new Map<string, SelectOption[]>();
  const newOptions: string[] = [];
  const targetOf = (a: Assignment): BaseField => {
    const field = fieldById.get(a.fieldId)!;
    if (field.type !== "single_select" && field.type !== "multi_select") return field;
    let copy = working.get(field.id);
    if (!copy) {
      copy = { ...field, config: { ...field.config, options: [...(field.config.options ?? [])] } };
      working.set(field.id, copy);
    }
    return copy;
  };
  const needsPeople = spec.assignments.some((a) => {
    const target = fieldById.get(a.fieldId);
    return target?.type === "user" || a.value.kind === "match" || a.value.kind === "field";
  });
  const members = needsPeople ? await workspaceMembers(open.base.workspaceId) : [];
  const how: Conversion = {
    addOption: (field, name) => {
      const list = field.config.options!;
      if (list.length >= MAX_OPTIONS) return null;
      const option = { id: newId(), name: name.slice(0, 200), color: nextOptionColor(list.length) };
      list.push(option);
      optionsAdded.set(field.id, list);
      newOptions.push(option.name);
      return option;
    },
    user: (text) => {
      const lower = text.trim().toLowerCase();
      return (
        members.find(
          (m) =>
            m.id === text || m.name.toLowerCase() === lower || m.username.toLowerCase() === lower,
        )?.id ?? null
      );
    },
    userName: (id) => members.find((m) => m.id === id)?.name ?? id,
  };

  const records = byId(
    await getRecords(
      open,
      spec.tableId,
      pairs.map((x) => x.lid),
    ),
  );
  const matchIds = [...new Set(pairs.map((x) => x.mid).filter((id): id is number => id !== null))];
  const matches = spec.match ? byId(await getRecords(open, spec.match.tableId, matchIds)) : null;
  const table = open.schema.tables.find((t) => t.id === spec.tableId)!;
  const primary = table.primaryFieldId ? fieldById.get(table.primaryFieldId) : undefined;

  const step: FillStep = {
    scanned: pairs.length,
    changed: 0,
    unmatched: 0,
    skippedSeveral: 0,
    unconverted: 0,
    newOptions,
    sample: [],
    undo: [],
    cursor: pairs.length ? pairs[pairs.length - 1]!.lid : (options.cursor ?? null),
    done: pairs.length < FILL_CHUNK,
  };
  const updates: { id: number; cells: Record<string, unknown> }[] = [];

  for (const pair of pairs) {
    const record = records.get(pair.lid);
    if (!record) continue;
    const match = pair.mid !== null ? (matches?.get(pair.mid) ?? null) : null;
    // With a match defined this is UPDATE … FROM: records without one are left alone.
    if (spec.match && !match) {
      step.unmatched++;
      continue;
    }
    if (spec.match && spec.multiple === "skip" && pair.n > 1) {
      step.skippedSeveral++;
      continue;
    }
    const cells: Record<string, unknown> = {};
    const before: Record<string, unknown> = {};
    const shown: FillChange["cells"] = [];
    for (const a of spec.assignments) {
      const target = targetOf(a);
      const current = record.cells[target.id];
      if (a.write === "fill_empty" && !isEmptyValue(current)) continue;
      let next: unknown;
      if (a.value.kind === "clear") next = target.type === "link" ? [] : null;
      else if (a.value.kind === "link") next = match ? [match.id] : [];
      else if (a.value.kind === "constant") {
        const parsed = parseText(target, a.value.text, {
          addOption: how.addOption,
          user: how.user,
        });
        if (parsed === undefined) continue;
        next = parsed;
      } else {
        const from = a.value.kind === "match" ? match : record;
        const source = fieldById.get(a.value.fieldId);
        if (!from || !source) continue;
        const converted = convert(source, from.cells[source.id], target, how);
        if (!converted) continue;
        if (converted.failed) {
          step.unconverted++;
          continue;
        }
        next = converted.value;
      }
      const isLink = target.type === "link";
      const was = isLink ? linkIds(current) : current;
      if (same(was, next)) continue;
      cells[target.id] = next;
      before[target.id] = isLink ? was : (current ?? null);
      if (step.sample.length < SAMPLE_SIZE)
        shown.push({
          fieldId: target.id,
          before: valueToText(target, current, { userName: how.userName }),
          after: isLink
            ? match && (next as number[]).length
              ? labelOf(match, spec.match!.tableId, open, how)
              : ""
            : valueToText(target, next, { userName: how.userName }),
        });
    }
    if (!Object.keys(cells).length) continue;
    step.changed++;
    updates.push({ id: record.id, cells });
    step.undo.push({ id: record.id, cells: before });
    if (shown.length)
      step.sample.push({
        id: record.id,
        label: primary
          ? valueToText(primary, record.cells[primary.id], { userName: how.userName })
          : "",
        cells: shown,
      });
  }

  if (options.dryRun) {
    step.undo = [];
    return step;
  }

  if (optionsAdded.size) {
    await open.store.batch(
      [...optionsAdded].map(([fieldId, list]) => ({
        sql: `UPDATE ${open.store.table("_fields")} SET config = ? WHERE id = ?`,
        params: [JSON.stringify({ ...working.get(fieldId)!.config, options: list }), fieldId],
      })),
    );
    invalidateSchema(open.base.id);
    // New select options are a structure change other isolates must see too.
    open.base.updatedAt = await bumpBaseRevision(open.base);
    open.schema = await loadSchema(open.base.id, open.store, open.base.updatedAt);
  }
  if (updates.length) await updateAndEmit(open, spec.tableId, updates);
  return step;
}

function labelOf(record: RecordDTO, tableId: string, open: OpenBase, how: Conversion): string {
  const table = open.schema.tables.find((t) => t.id === tableId);
  const primary = open.schema.fields.find((f) => f.id === table?.primaryFieldId);
  const text = primary
    ? valueToText(primary, record.cells[primary.id], { userName: how.userName })
    : "";
  return text || `#${record.id}`;
}

function statement(f: Frag): [string, unknown[]] {
  if (f.params.length > MAX_PARAMS) throw badRequest("This query is too complex");
  return [f.text, f.params];
}

/** Puts back what a fill changed, for records that still exist. */
export async function undoBaseFill(
  open: OpenBase,
  tableId: string,
  undo: { id: number; cells: Record<string, unknown> }[],
): Promise<number> {
  const fields = new Map(
    open.schema.fields.filter((f) => f.tableId === tableId).map((f) => [f.id, f]),
  );
  const ids = undo.map((u) => u.id);
  const existing = byId(await getRecords(open, tableId, ids));
  const updates = undo
    .filter((u) => existing.has(u.id))
    .map((u) => ({
      id: u.id,
      cells: Object.fromEntries(Object.entries(u.cells).filter(([fieldId]) => fields.has(fieldId))),
    }))
    .filter((u) => Object.keys(u.cells).length);
  if (updates.length) await updateAndEmit(open, tableId, updates);
  return updates.length;
}
