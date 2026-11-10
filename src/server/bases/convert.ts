import type { BaseField, SelectOption } from "@/bases/types";
import { TEXT_TYPES } from "@/bases/types";
import { normaliseDate, parseNumberText, splitList, truthyText } from "@/bases/values";
import { badRequest } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { columnName, indexName, quoteColumn, tableName } from "./ident";
import type { OpenBase } from "./registry";
import type { Statement } from "./store";

const NUMERIC = new Set(["number", "currency", "percent", "rating"]);
const MAX_DISTINCT = 2000;

/**
 * Rewrites a stored column's values for a new field type in place. Most conversions are one
 * UPDATE; text to select or date reads the distinct values once and maps them with a single
 * JSON parameter, so even large tables convert in one statement.
 */
export async function convertStatements(
  open: OpenBase,
  from: BaseField,
  to: BaseField,
): Promise<{ statements: Statement[]; config?: Partial<BaseField["config"]> }> {
  const t = open.store.table(tableName(from.tableId));
  const c = quoteColumn(columnName(from.id));
  const update = (expr: string, params: unknown[] = []): Statement => ({
    sql: `UPDATE ${t} SET ${c} = ${expr}`,
    params,
  });
  const dropIndex: Statement = {
    sql: `DROP INDEX IF EXISTS ${open.store.table(indexName(from.tableId, from.id))}`,
  };
  const optionsJson = JSON.stringify(from.config.options ?? []);
  const nameOf = `(SELECT json_extract(o.value, '$.name') FROM json_each(?) o WHERE json_extract(o.value, '$.id') = ${c})`;
  const namesOf = `(SELECT group_concat(json_extract(o.value, '$.name'), ', ') FROM json_each(CASE WHEN json_valid(${c}) THEN ${c} ELSE '[]' END) m JOIN json_each(?) o ON json_extract(o.value, '$.id') = m.value)`;

  // To text-like.
  if (TEXT_TYPES.has(to.type)) {
    if (TEXT_TYPES.has(from.type)) return { statements: [] };
    if (NUMERIC.has(from.type)) return { statements: [dropIndex, update(`CAST(${c} AS TEXT)`)] };
    if (from.type === "checkbox")
      return { statements: [dropIndex, update(`CASE WHEN ${c} = 1 THEN 'checked' END`)] };
    if (from.type === "single_select")
      return { statements: [dropIndex, update(nameOf, [optionsJson])] };
    if (from.type === "multi_select")
      return { statements: [dropIndex, update(namesOf, [optionsJson])] };
    if (from.type === "date") return { statements: [dropIndex] };
    if (from.type === "attachment")
      return {
        statements: [
          dropIndex,
          update(
            `(SELECT group_concat(json_extract(a.value, '$.name'), ', ') FROM json_each(CASE WHEN json_valid(${c}) THEN ${c} ELSE '[]' END) a)`,
          ),
        ],
      };
    return { statements: [dropIndex, update("NULL")] };
  }

  if (NUMERIC.has(to.type)) {
    if (NUMERIC.has(from.type)) {
      if (to.type === "rating")
        return {
          statements: [update(`max(0, min(?, round(${c})))`, [to.config.max ?? 5])],
        };
      return { statements: [] };
    }
    if (from.type === "checkbox") return { statements: [dropIndex] };
    if (TEXT_TYPES.has(from.type) || from.type === "single_select") {
      const source = from.type === "single_select" ? nameOf : c;
      const distinct = await distinctValues(
        open,
        from,
        source,
        from.type === "single_select" ? [optionsJson] : [],
      );
      const map: Record<string, number | null> = {};
      for (const v of distinct) map[v] = parseNumberText(v, to.type === "percent");
      return {
        statements: [
          dropIndex,
          update(`json_extract(?, '$.' || json_quote(${source}))`, [
            JSON.stringify(map),
            ...(from.type === "single_select" ? [optionsJson] : []),
          ]),
        ],
      };
    }
    return { statements: [dropIndex, update("NULL")] };
  }

  if (to.type === "checkbox") {
    if (NUMERIC.has(from.type))
      return { statements: [dropIndex, update(`CASE WHEN ${c} <> 0 THEN 1 ELSE 0 END`)] };
    if (TEXT_TYPES.has(from.type)) {
      const distinct = await distinctValues(open, from, c);
      const truthy = distinct.filter(truthyText);
      return {
        statements: [
          dropIndex,
          update(`CASE WHEN ${c} IN (SELECT value FROM json_each(?)) THEN 1 ELSE 0 END`, [
            JSON.stringify(truthy),
          ]),
        ],
      };
    }
    return {
      statements: [
        dropIndex,
        update(`CASE WHEN ${c} IS NULL OR ${c} = '' OR ${c} = '[]' THEN 0 ELSE 1 END`),
      ],
    };
  }

  if (to.type === "single_select" || to.type === "multi_select") {
    const options: SelectOption[] = [...(to.config.options ?? [])];
    const byName = new Map(options.map((o) => [o.name.toLowerCase(), o]));
    const optionFor = (name: string) => {
      const key = name.trim().toLowerCase();
      let option = byName.get(key);
      if (!option) {
        option = { id: newId(), name: name.trim().slice(0, 200), color: palette(options.length) };
        options.push(option);
        byName.set(key, option);
      }
      return option;
    };
    if (from.type === "single_select" && to.type === "multi_select") {
      for (const o of from.config.options ?? [])
        if (!byName.has(o.name.toLowerCase())) {
          options.push(o);
          byName.set(o.name.toLowerCase(), o);
        }
      return {
        statements: [
          dropIndex,
          update(`CASE WHEN ${c} IS NULL OR ${c} = '' THEN NULL ELSE json_array(${c}) END`),
        ],
        config: { options },
      };
    }
    if (from.type === "multi_select" && to.type === "single_select") {
      for (const o of from.config.options ?? [])
        if (!byName.has(o.name.toLowerCase())) {
          options.push(o);
          byName.set(o.name.toLowerCase(), o);
        }
      return {
        statements: [
          dropIndex,
          update(`CASE WHEN json_valid(${c}) THEN json_extract(${c}, '$[0]') END`),
        ],
        config: { options },
      };
    }
    const source =
      from.type === "single_select"
        ? nameOf
        : from.type === "multi_select"
          ? namesOf
          : `CAST(${c} AS TEXT)`;
    const sourceParams =
      from.type === "single_select" || from.type === "multi_select" ? [optionsJson] : [];
    const distinct = await distinctValues(open, from, source, sourceParams);
    const map: Record<string, unknown> = {};
    for (const v of distinct) {
      if (to.type === "single_select") map[v] = optionFor(v).id;
      else map[v] = JSON.stringify(splitList(v).map((n) => optionFor(n).id));
    }
    if (options.length > 500) throw badRequest("Too many distinct values to make options from");
    return {
      statements: [
        dropIndex,
        update(`json_extract(?, '$.' || json_quote(${source}))`, [
          JSON.stringify(map),
          ...sourceParams,
        ]),
      ],
      config: { options },
    };
  }

  if (to.type === "date") {
    if (from.type === "date") {
      if (to.config.includeTime && !from.config.includeTime)
        return {
          statements: [
            update(`CASE WHEN length(${c}) = 10 THEN ${c} || 'T00:00:00.000Z' ELSE ${c} END`),
          ],
        };
      if (!to.config.includeTime && from.config.includeTime)
        return { statements: [update(`substr(${c}, 1, 10)`)] };
      return { statements: [] };
    }
    if (TEXT_TYPES.has(from.type) || NUMERIC.has(from.type)) {
      // Digit-run timestamps (20241103110933) are nearly all distinct, so they are rebuilt in
      // SQL rather than mapped value by value; `datetime()` rejects ones that are not real.
      const digits = NUMERIC.has(from.type)
        ? `CAST(CAST(${c} AS INTEGER) AS TEXT)`
        : `trim(CAST(${c} AS TEXT))`;
      const isDigits = `(${digits} <> '' AND ${digits} NOT GLOB '*[^0-9]*' AND length(${digits}) IN (8, 12, 14))`;
      const part = (from: number) => `substr(${digits}, ${from}, 2)`;
      const iso = `substr(${digits}, 1, 4) || '-' || ${part(5)} || '-' || ${part(7)} || 'T' || CASE WHEN length(${digits}) >= 12 THEN ${part(9)} || ':' || ${part(11)} ELSE '00:00' END || ':' || CASE WHEN length(${digits}) = 14 THEN ${part(13)} ELSE '00' END`;
      // strftime round-trips only a real calendar date and time (no 31 February, no 25:00).
      const compact = `CASE WHEN strftime('%Y-%m-%dT%H:%M:%S', ${iso}) = ${iso} THEN ${
        to.config.includeTime ? `${iso} || '.000Z'` : `substr(${iso}, 1, 10)`
      } END`;
      const distinct = await distinctValues(
        open,
        from,
        `CAST(${c} AS TEXT)`,
        [],
        `NOT ${isDigits}`,
      );
      const map: Record<string, string | null> = {};
      for (const v of distinct) map[v] = normaliseDate(v, !!to.config.includeTime);
      return {
        statements: [
          dropIndex,
          update(
            `CASE WHEN ${isDigits} THEN ${compact} ELSE json_extract(?, '$.' || json_quote(CAST(${c} AS TEXT))) END`,
            [JSON.stringify(map)],
          ),
        ],
      };
    }
    return { statements: [dropIndex, update("NULL")] };
  }

  if (to.type === "user" && from.type === "user") return { statements: [] };
  if (to.type === "attachment" && from.type === "attachment") return { statements: [] };
  return { statements: [dropIndex, update("NULL")] };
}

const PALETTE = ["blue", "green", "orange", "purple", "pink", "yellow", "red", "brown", "gray"];
const palette = (i: number) => PALETTE[i % PALETTE.length]!;

async function distinctValues(
  open: OpenBase,
  field: BaseField,
  expr: string,
  params: unknown[] = [],
  /** A trusted SQL condition narrowing which rows are read (built here, never from input). */
  where?: string,
): Promise<string[]> {
  const t = open.store.table(tableName(field.tableId));
  const rows = await open.store.all<{ v: string | null }>(
    `SELECT DISTINCT ${expr} AS v FROM ${t} WHERE ${quoteColumn(columnName(field.id))} IS NOT NULL${where ? ` AND ${where}` : ""} LIMIT ${MAX_DISTINCT + 1}`,
    params,
  );
  if (rows.length > MAX_DISTINCT)
    throw badRequest("This field has too many distinct values to convert automatically");
  return rows.map((r) => r.v).filter((v): v is string => typeof v === "string" && v !== "");
}
