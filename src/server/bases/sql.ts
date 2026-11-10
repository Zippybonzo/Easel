import { isGroup } from "@/bases/filter-eval";
import { NO_VALUE_OPERATORS, operatorKind, resolveDateRange } from "@/bases/operators";
import type {
  AggregateFn,
  BaseField,
  BaseTable,
  FilterCondition,
  FilterGroup,
  SortSpec,
} from "@/bases/types";
import { STORED_TYPES } from "@/bases/types";
import { alias, columnName, junctionName, quoteColumn, quoteTable, tableName } from "./ident";

/** A SQL fragment and its bound parameters, in the order the `?`s appear. */
export type Frag = { text: string; params: unknown[] };

export const frag = (text: string, params: unknown[] = []): Frag => ({ text, params });

/** One bound parameter. */
export const p = (value: unknown): Frag => ({ text: "?", params: [value] });

export function join(parts: Frag[], sep: string): Frag {
  return {
    text: parts.map((p) => p.text).join(sep),
    params: parts.flatMap((p) => p.params),
  };
}

/** Builds `text` with each `%s` replaced by the next fragment. */
export function compose(template: string, ...parts: Frag[]): Frag {
  const pieces = template.split("%s");
  if (pieces.length - 1 !== parts.length) throw new Error("compose: fragment count mismatch");
  let text = pieces[0]!;
  const params: unknown[] = [];
  parts.forEach((p, i) => {
    text += p.text + pieces[i + 1]!;
    params.push(...p.params);
  });
  return { text, params };
}

export type CompileContext = {
  prefix: string;
  tables: Map<string, BaseTable>;
  fields: Map<string, BaseField>;
  me?: string | null;
  now?: Date;
};

const MAX_DEPTH = 3;

const tbl = (ctx: CompileContext, tableId: string) => quoteTable(ctx.prefix, tableName(tableId));
const junction = (ctx: CompileContext, fieldId: string) =>
  quoteTable(ctx.prefix, junctionName(fieldId));
const col = (a: string, column: string) => `${a}.${quoteColumn(column)}`;

/** The linked side's junction columns for a link field. */
function linkSides(field: BaseField): { mine: "a" | "b"; other: "a" | "b" } {
  return field.config.side === "b" ? { mine: "b", other: "a" } : { mine: "a", other: "b" };
}

function linkJoin(
  ctx: CompileContext,
  link: BaseField,
  depth: number,
): { from: string; target: string; inner: string } | null {
  const targetId = link.config.tableId;
  const owner = link.config.junction;
  if (!targetId || !owner || !ctx.tables.has(targetId)) return null;
  if (depth + 1 > MAX_DEPTH) return null;
  const outer = alias(depth);
  const inner = alias(depth + 1);
  const j = `j${depth + 1}`;
  const { mine, other } = linkSides(link);
  return {
    from: `FROM ${junction(ctx, owner)} ${j} JOIN ${tbl(ctx, targetId)} ${inner} ON ${inner}."id" = ${j}."${other}" WHERE ${j}."${mine}" = ${outer}."id"`,
    target: targetId,
    inner: String(depth + 1),
  };
}

function primaryOf(ctx: CompileContext, tableId: string): BaseField | null {
  const table = ctx.tables.get(tableId);
  return table?.primaryFieldId ? (ctx.fields.get(table.primaryFieldId) ?? null) : null;
}

/** The value of a field as SQL; for link and lookup fields a JSON array. */
export function valueExpr(ctx: CompileContext, field: BaseField, depth = 0): Frag {
  const a = alias(depth);
  if (STORED_TYPES.has(field.type)) return frag(col(a, columnName(field.id)));
  switch (field.type) {
    case "formula":
      // The formula's last stored result (see formula-store.ts); display computes it afresh.
      return field.config.expression ? frag(col(a, columnName(field.id))) : frag("NULL");
    case "autonumber":
      return frag(`${a}."id"`);
    case "created_time":
      return frag(`${a}."_created_at"`);
    case "modified_time":
      return frag(`${a}."_updated_at"`);
    case "created_by":
      return frag(`${a}."_created_by"`);
    case "modified_by":
      return frag(`${a}."_updated_by"`);
    case "link": {
      const j = linkJoin(ctx, field, depth);
      if (!j) return frag("NULL");
      const primary = primaryOf(ctx, j.target);
      const label = primary ? textExpr(ctx, primary, depth + 1) : frag(`${alias(depth + 1)}."id"`);
      return compose(
        `(SELECT json_group_array(json_object('id', ${alias(depth + 1)}."id", 'label', %s)) ${j.from})`,
        label,
      );
    }
    case "lookup": {
      const link = ctx.fields.get(field.config.linkFieldId ?? "");
      const target = ctx.fields.get(field.config.fieldId ?? "");
      if (!link || link.type !== "link" || !target) return frag("NULL");
      const j = linkJoin(ctx, link, depth);
      if (!j || target.tableId !== j.target) return frag("NULL");
      const inner = valueExpr(ctx, target, depth + 1);
      const listy = ["multi_select", "user", "attachment", "link", "lookup"].includes(target.type);
      return compose(`(SELECT json_group_array(${listy ? "json(%s)" : "%s"}) ${j.from})`, inner);
    }
    case "rollup":
    case "count": {
      const link = ctx.fields.get(field.config.linkFieldId ?? "");
      if (!link || link.type !== "link") return frag("NULL");
      const j = linkJoin(ctx, link, depth);
      if (!j) return frag("NULL");
      if (field.type === "count") return frag(`(SELECT COUNT(*) ${j.from})`);
      const target = ctx.fields.get(field.config.fieldId ?? "");
      if (!target || target.tableId !== j.target) return frag("NULL");
      const fn = field.config.fn ?? "sum";
      if (fn === "count") return frag(`(SELECT COUNT(*) ${j.from})`);
      if (fn === "concat")
        return compose(
          `(SELECT group_concat(%s, ', ') ${j.from})`,
          textExpr(ctx, target, depth + 1),
        );
      const inner = valueExpr(ctx, target, depth + 1);
      const sqlFn = {
        sum: "TOTAL",
        avg: "AVG",
        min: "MIN",
        max: "MAX",
        count_values: "COUNT",
        count_unique: "COUNT",
      }[fn];
      if (!sqlFn) return frag("NULL");
      return compose(
        `(SELECT ${sqlFn}(${fn === "count_unique" ? "DISTINCT " : ""}%s) ${j.from})`,
        inner,
      );
    }
    default:
      return frag("NULL");
  }
}

/** The value as text, for text filters, search, labels and concatenation. */
export function textExpr(ctx: CompileContext, field: BaseField, depth = 0): Frag {
  switch (field.type) {
    case "single_select":
      return compose(
        "(SELECT json_extract(o.value, '$.name') FROM json_each(%s) o WHERE json_extract(o.value, '$.id') = %s)",
        p(JSON.stringify(field.config.options ?? [])),
        valueExpr(ctx, field, depth),
      );
    case "multi_select": {
      const v = valueExpr(ctx, field, depth);
      return {
        text: `(SELECT group_concat(json_extract(o.value, '$.name'), ', ') FROM json_each(coalesce(${v.text}, '[]')) m JOIN json_each(?) o ON json_extract(o.value, '$.id') = m.value)`,
        params: [...v.params, JSON.stringify(field.config.options ?? [])],
      };
    }
    case "link": {
      const j = linkJoin(ctx, field, depth);
      if (!j) return frag("NULL");
      const primary = primaryOf(ctx, j.target);
      const label = primary ? textExpr(ctx, primary, depth + 1) : frag(`${alias(depth + 1)}."id"`);
      return compose(`(SELECT group_concat(%s, ', ') ${j.from})`, label);
    }
    case "lookup": {
      const link = ctx.fields.get(field.config.linkFieldId ?? "");
      const target = ctx.fields.get(field.config.fieldId ?? "");
      if (!link || link.type !== "link" || !target) return frag("NULL");
      const j = linkJoin(ctx, link, depth);
      if (!j || target.tableId !== j.target) return frag("NULL");
      return compose(`(SELECT group_concat(%s, ', ') ${j.from})`, textExpr(ctx, target, depth + 1));
    }
    case "attachment": {
      const v = valueExpr(ctx, field, depth);
      return {
        text: `(SELECT group_concat(json_extract(a.value, '$.name'), ', ') FROM json_each(coalesce(${v.text}, '[]')) a)`,
        params: v.params,
      };
    }
    case "checkbox": {
      const v = valueExpr(ctx, field, depth);
      return { text: `(CASE WHEN ${v.text} = 1 THEN 'checked' END)`, params: v.params };
    }
    case "number":
    case "currency":
    case "percent":
    case "rating":
    case "autonumber":
    case "count":
    case "rollup": {
      const v = valueExpr(ctx, field, depth);
      return { text: `CAST(${v.text} AS TEXT)`, params: v.params };
    }
    case "formula": {
      const v = valueExpr(ctx, field, depth);
      return { text: `CAST(${v.text} AS TEXT)`, params: v.params };
    }
    case "button":
      return frag("NULL");
    default:
      return valueExpr(ctx, field, depth);
  }
}

/** A value suitable for ORDER BY. */
export function sortExpr(ctx: CompileContext, field: BaseField): Frag {
  if (field.type === "single_select") {
    const v = valueExpr(ctx, field);
    return {
      text: `(SELECT CAST(key AS INTEGER) FROM json_each(?) WHERE value = ${v.text})`,
      params: [JSON.stringify((field.config.options ?? []).map((o) => o.id)), ...v.params],
    };
  }
  if (["link", "lookup", "multi_select", "attachment"].includes(field.type))
    return textExpr(ctx, field);
  return valueExpr(ctx, field);
}

const emptyText = (e: Frag) => compose("(%s IS NULL OR %s = '')", e, e);
const emptyList = (e: Frag) => compose("(%s IS NULL OR %s = '' OR %s = '[]')", e, e, e);

const listParam = (value: unknown, me?: string | null) =>
  JSON.stringify(
    (Array.isArray(value) ? value : value === null || value === undefined ? [] : [value]).map(
      (v) => (v === "me" && me ? me : String(v)),
    ),
  );

function conditionSql(ctx: CompileContext, c: FilterCondition): Frag | null {
  const field = ctx.fields.get(c.fieldId);
  if (!field) return null;
  const kind = operatorKind(field);
  if (!kind) return null;
  const op = c.operator;
  const needsValue = !NO_VALUE_OPERATORS.has(op);
  if (
    needsValue &&
    (c.value === undefined ||
      c.value === null ||
      c.value === "" ||
      (Array.isArray(c.value) && !c.value.length))
  )
    return null;

  switch (kind) {
    case "text": {
      const e = textExpr(ctx, field);
      const low = compose("lower(coalesce(%s, ''))", e);
      const v = String(c.value ?? "");
      if (op === "is_empty") return emptyText(e);
      if (op === "is_not_empty") return compose("NOT %s", emptyText(e));
      if (op === "contains") return compose("instr(%s, lower(%s)) > 0", low, p(v));
      if (op === "not_contains") return compose("instr(%s, lower(%s)) = 0", low, p(v));
      if (op === "is") return compose("%s = lower(%s)", low, p(v));
      if (op === "is_not") return compose("%s <> lower(%s)", low, p(v));
      if (op === "starts_with")
        return compose("substr(%s, 1, length(%s)) = lower(%s)", low, p(v), p(v));
      if (op === "ends_with")
        return compose(
          "(length(%s) <= length(%s) AND substr(%s, -length(%s)) = lower(%s))",
          p(v),
          low,
          low,
          p(v),
          p(v),
        );
      return null;
    }
    case "number": {
      const e = valueExpr(ctx, field);
      if (op === "is_empty") return compose("%s IS NULL", e);
      if (op === "is_not_empty") return compose("%s IS NOT NULL", e);
      const n = Number(c.value);
      if (!Number.isFinite(n)) return null;
      const cmp = { eq: "=", gt: ">", gte: ">=", lt: "<", lte: "<=" }[op];
      if (cmp) return compose(`%s ${cmp} %s`, e, p(n));
      if (op === "neq") return compose("(%s IS NULL OR %s <> %s)", e, e, p(n));
      return null;
    }
    case "checkbox": {
      const e = valueExpr(ctx, field);
      if (op === "checked" || op === "is_not_empty") return compose("coalesce(%s, 0) = 1", e);
      if (op === "unchecked" || op === "is_empty") return compose("coalesce(%s, 0) = 0", e);
      return null;
    }
    case "select": {
      const e = valueExpr(ctx, field);
      if (op === "is_empty") return emptyText(e);
      if (op === "is_not_empty") return compose("NOT %s", emptyText(e));
      const first = Array.isArray(c.value) ? c.value[0] : c.value;
      if (op === "is") return compose("%s = %s", e, p(String(first)));
      if (op === "is_not") return compose("(%s IS NULL OR %s <> %s)", e, e, p(String(first)));
      if (op === "is_any_of")
        return compose("%s IN (SELECT value FROM json_each(%s))", e, p(listParam(c.value)));
      if (op === "is_none_of")
        return compose(
          "(%s IS NULL OR %s NOT IN (SELECT value FROM json_each(%s)))",
          e,
          e,
          p(listParam(c.value)),
        );
      return null;
    }
    case "multi": {
      const e = valueExpr(ctx, field);
      if (op === "is_empty") return emptyList(e);
      if (op === "is_not_empty") return compose("NOT %s", emptyList(e));
      const wanted = p(listParam(c.value, ctx.me));
      const have = compose("json_each(CASE WHEN json_valid(%s) THEN %s ELSE '[]' END)", e, e);
      if (op === "has_any_of")
        return compose(
          "EXISTS (SELECT 1 FROM %s m WHERE m.value IN (SELECT value FROM json_each(%s)))",
          have,
          wanted,
        );
      if (op === "has_none_of")
        return compose(
          "NOT EXISTS (SELECT 1 FROM %s m WHERE m.value IN (SELECT value FROM json_each(%s)))",
          have,
          wanted,
        );
      if (op === "has_all_of")
        return compose(
          "NOT EXISTS (SELECT 1 FROM json_each(%s) w WHERE w.value NOT IN (SELECT m.value FROM %s m))",
          wanted,
          have,
        );
      return null;
    }
    case "user1": {
      const e = valueExpr(ctx, field);
      if (op === "is_empty") return emptyText(e);
      if (op === "is_not_empty") return compose("NOT %s", emptyText(e));
      const wanted = p(listParam(c.value, ctx.me));
      if (op === "is_any_of") return compose("%s IN (SELECT value FROM json_each(%s))", e, wanted);
      if (op === "is_none_of")
        return compose("(%s IS NULL OR %s NOT IN (SELECT value FROM json_each(%s)))", e, e, wanted);
      return null;
    }
    case "date": {
      const e = valueExpr(ctx, field);
      if (op === "is_empty") return emptyText(e);
      if (op === "is_not_empty") return compose("NOT %s", emptyText(e));
      const range = resolveDateRange(c.value, ctx.now);
      if (!range) return null;
      const d = compose("substr(%s, 1, 10)", e);
      if (op === "is" || op === "is_within")
        return compose("%s BETWEEN %s AND %s", d, p(range.start), p(range.end));
      if (op === "is_before") return compose("%s < %s", d, p(range.start));
      if (op === "is_after") return compose("%s > %s", d, p(range.end));
      if (op === "is_on_or_before") return compose("%s <= %s", d, p(range.end));
      if (op === "is_on_or_after") return compose("%s >= %s", d, p(range.start));
      return null;
    }
    case "files": {
      const e = valueExpr(ctx, field);
      if (op === "is_empty") return emptyList(e);
      if (op === "is_not_empty") return compose("NOT %s", emptyList(e));
      return null;
    }
  }
}

/** Compiles a filter tree; returns null when nothing in it applies. */
export function filterSql(
  ctx: CompileContext,
  filter: FilterGroup | null | undefined,
  depth = 0,
): Frag | null {
  if (!filter || !Array.isArray(filter.conditions) || depth > 4) return null;
  const parts: Frag[] = [];
  for (const c of filter.conditions.slice(0, 50)) {
    const part = isGroup(c) ? filterSql(ctx, c, depth + 1) : conditionSql(ctx, c);
    if (part) parts.push(compose("(%s)", part));
  }
  if (!parts.length) return null;
  return join(parts, filter.op === "or" ? " OR " : " AND ");
}

/** Matches records whose searchable text contains `query`. */
export function searchSql(ctx: CompileContext, fields: BaseField[], query: string): Frag | null {
  const q = query.trim();
  if (!q) return null;
  const searchable = fields.filter((f) =>
    [
      "text",
      "long_text",
      "email",
      "url",
      "phone",
      "number",
      "currency",
      "percent",
      "single_select",
      "multi_select",
      "date",
      "link",
      "autonumber",
    ].includes(f.type),
  );
  if (!searchable.length) return frag("0");
  const haystack = join(
    searchable.map((f) => compose("coalesce(%s, '')", textExpr(ctx, f))),
    " || ' ' || ",
  );
  return compose("instr(lower(%s), lower(%s)) > 0", haystack, p(q.slice(0, 200)));
}

/** A record's place in its table's own order: where it was dragged to, else its id. */
export const ROW_ORDER = `coalesce(${alias(0)}."_pos", ${alias(0)}."id")`;

/**
 * `tail` breaks ties and orders an unsorted view: the table's own row order, or plain ids for
 * callers that page by "id greater than" (exports), where the two must agree.
 */
export function orderSql(
  ctx: CompileContext,
  sorts: SortSpec[],
  groupFirst?: Frag | null,
  tail: "rows" | "id" = "rows",
): Frag {
  const parts: Frag[] = [];
  if (groupFirst) parts.push(groupFirst);
  for (const s of sorts.slice(0, 10)) {
    const field = ctx.fields.get(s.fieldId);
    if (!field || field.type === "button") continue;
    const e = sortExpr(ctx, field);
    const dir = s.dir === "desc" ? "DESC" : "ASC";
    // Empty values sort last in both directions.
    parts.push(compose(`(%s IS NULL) ASC, %s ${dir}`, e, e));
  }
  if (tail === "rows") parts.push(frag(`${ROW_ORDER} ASC`));
  parts.push(frag(`${alias(0)}."id" ASC`));
  return join(parts, ", ");
}

export function groupKeyExpr(ctx: CompileContext, field: BaseField): Frag {
  if (field.type === "date" || field.type === "created_time" || field.type === "modified_time")
    return compose("substr(%s, 1, 10)", valueExpr(ctx, field));
  if (field.type === "link" || field.type === "lookup") return textExpr(ctx, field);
  if (field.type === "checkbox") return compose("coalesce(%s, 0)", valueExpr(ctx, field));
  return valueExpr(ctx, field);
}

/** ORDER BY term placing rows in the same order as `groupsSql` lists the groups. */
export function groupOrderExpr(ctx: CompileContext, field: BaseField, dir: "asc" | "desc"): Frag {
  const d = dir === "desc" ? "DESC" : "ASC";
  if (field.type === "single_select") {
    const e = sortExpr(ctx, field);
    return compose(`%s IS NULL ${d === "ASC" ? "DESC" : "ASC"}, %s ${d}`, e, e);
  }
  const e = groupKeyExpr(ctx, field);
  return compose(`%s IS NULL ${d === "ASC" ? "DESC" : "ASC"}, %s ${d}`, e, e);
}

export function aggregateSql(ctx: CompileContext, field: BaseField, fn: AggregateFn): Frag | null {
  const kind = operatorKind(field);
  const list = ["multi_select", "user", "attachment"].includes(field.type);
  const e =
    field.type === "link" || field.type === "lookup" ? textExpr(ctx, field) : valueExpr(ctx, field);
  const empty =
    field.type === "checkbox"
      ? compose("coalesce(%s, 0) = 0", e)
      : list
        ? emptyList(e)
        : emptyText(e);
  switch (fn) {
    case "empty":
    case "percent_empty":
      return compose("TOTAL(CASE WHEN %s THEN 1 ELSE 0 END)", empty);
    case "filled":
    case "percent_filled":
      return compose("TOTAL(CASE WHEN %s THEN 0 ELSE 1 END)", empty);
    case "unique":
      return compose("COUNT(DISTINCT %s)", e);
    case "checked":
      return compose("TOTAL(CASE WHEN coalesce(%s, 0) = 1 THEN 1 ELSE 0 END)", e);
    case "unchecked":
      return compose("TOTAL(CASE WHEN coalesce(%s, 0) = 1 THEN 0 ELSE 1 END)", e);
    case "sum":
      return kind === "number" ? compose("TOTAL(%s)", e) : null;
    case "avg":
      return kind === "number" ? compose("AVG(%s)", e) : null;
    case "min":
      return kind === "number" || kind === "date" ? compose("MIN(%s)", e) : null;
    case "max":
      return kind === "number" || kind === "date" ? compose("MAX(%s)", e) : null;
    default:
      return null;
  }
}

export const recordTable = tbl;
export { MAX_DEPTH };
