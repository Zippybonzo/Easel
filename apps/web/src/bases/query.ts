import { OPERATOR_LABELS } from "./operators";
import type { BaseField, BaseTable, FilterCondition, FilterGroup, SortSpec } from "./types";
import { STORED_TYPES } from "./types";

/**
 * A base query reads one table, optionally matched against a second table the way SQL joins
 * on keys, and either returns the records (Find) or writes values into them (Fill). It is a
 * small typed spec, never SQL a person wrote: the server compiles it (src/server/bases/query.ts).
 */

export const MATCH_MODES = ["ignore_case", "equals", "trimmed", "number", "contains"] as const;
export type MatchMode = (typeof MATCH_MODES)[number];

export const MATCH_MODE_LABELS: Record<MatchMode, string> = {
  ignore_case: "is the same as (ignoring case)",
  equals: "is exactly",
  trimmed: "is the same as (ignoring spaces around)",
  number: "is the same number as",
  contains: "contains",
};

/** `left` is a field of the queried table, `right` a field of the matched table. */
export type MatchCondition = { left: string; right: string; mode: MatchMode };

export type QueryMatch = {
  tableId: string;
  filter?: FilterGroup | null;
  on: MatchCondition[];
};

export const KEEP_OPTIONS = ["all", "matched", "unmatched", "several"] as const;
export type QueryKeep = (typeof KEEP_OPTIONS)[number];

export const KEEP_LABELS: Record<QueryKeep, string> = {
  all: "All records",
  matched: "Only records with a match",
  unmatched: "Only records without a match",
  several: "Only records with several matches",
};

export type BaseQuerySpec = {
  tableId: string;
  filter?: FilterGroup | null;
  match?: QueryMatch | null;
  keep?: QueryKeep;
  sorts?: SortSpec[];
};

export type AssignmentValue =
  /** A field of the matched record, converted to the target field's type. */
  | { kind: "match"; fieldId: string }
  /** Another field of the same record. */
  | { kind: "field"; fieldId: string }
  /** Text typed by a person, parsed like a pasted cell. */
  | { kind: "constant"; text: string }
  /** A link to the matched record; the target must be a link field to the matched table. */
  | { kind: "link" }
  | { kind: "clear" };

export type Assignment = {
  fieldId: string;
  write: "overwrite" | "fill_empty";
  value: AssignmentValue;
};

export type BaseFillSpec = BaseQuerySpec & {
  assignments: Assignment[];
  /** When several records match: use the first (lowest id) or leave the record alone. */
  multiple: "first" | "skip";
};

export type QueryRow = {
  id: number;
  cells: Record<string, unknown>;
  /** How many records of the matched table matched this one. */
  matches: number;
  match: { id: number; cells: Record<string, unknown> } | null;
};

export type QueryCounts = { total: number; matched: number; several: number };

export type QueryPage = { rows: QueryRow[]; counts: QueryCounts; offset: number };

export type FillChange = {
  id: number;
  label: string;
  cells: { fieldId: string; before: string; after: string }[];
};

export type FillStep = {
  /** Records looked at in this step, and how they fared. */
  scanned: number;
  changed: number;
  unmatched: number;
  skippedSeveral: number;
  /** Values that could not be turned into the target field's type and were left alone. */
  unconverted: number;
  /** New select options this step added (or would add, in a preview). */
  newOptions: string[];
  sample: FillChange[];
  /** What each changed record held before, so the run can be put back. */
  undo: { id: number; cells: Record<string, unknown> }[];
  cursor: number | null;
  done: boolean;
};

/** Fields a fill may write to: stored columns and links. */
export const isWritable = (field: BaseField) =>
  STORED_TYPES.has(field.type) || field.type === "link";

/** The mode a new match condition starts with, from the two fields' types. */
export function defaultMatchMode(left?: BaseField | null, right?: BaseField | null): MatchMode {
  const numeric = (f?: BaseField | null) =>
    !!f &&
    ["number", "currency", "percent", "rating", "autonumber", "count", "rollup"].includes(f.type);
  return numeric(left) && numeric(right) ? "number" : "ignore_case";
}

export type SpecProblem = string | null;

/** Checks a spec against the base's current tables and fields; the first problem, or null. */
export function checkQuerySpec(
  spec: BaseQuerySpec,
  tables: BaseTable[],
  fields: BaseField[],
): SpecProblem {
  const table = tables.find((t) => t.id === spec.tableId);
  if (!table) return "Choose a table to query";
  const fieldOf = (id: string, tableId: string) =>
    fields.find((f) => f.id === id && f.tableId === tableId);
  if (spec.match) {
    const other = tables.find((t) => t.id === spec.match!.tableId);
    if (!other) return "Choose a table to match with";
    if (!spec.match.on.length) return "Add a condition that says how records match";
    if (spec.match.on.length > 3) return "A match can have up to three conditions";
    for (const c of spec.match.on) {
      if (!fieldOf(c.left, table.id)) return `Choose a field of ${table.name} to match on`;
      if (!fieldOf(c.right, other.id)) return `Choose a field of ${other.name} to match on`;
    }
  } else if (spec.keep && spec.keep !== "all") {
    return "Choose a table to match with first";
  }
  return null;
}

export function checkFillSpec(
  spec: BaseFillSpec,
  tables: BaseTable[],
  fields: BaseField[],
): SpecProblem {
  const problem = checkQuerySpec(spec, tables, fields);
  if (problem) return problem;
  if (!spec.assignments.length) return "Choose a field to fill";
  const seen = new Set<string>();
  for (const a of spec.assignments) {
    const target = fields.find((f) => f.id === a.fieldId && f.tableId === spec.tableId);
    if (!target) return "Choose a field to fill";
    if (!isWritable(target)) return `${target.name} is worked out for you and cannot be filled`;
    if (seen.has(target.id)) return `${target.name} is set twice`;
    seen.add(target.id);
    const v = a.value;
    if ((v.kind === "match" || v.kind === "link") && !spec.match)
      return "Choose a table to match with first";
    if (
      v.kind === "match" &&
      !fields.some((f) => f.id === v.fieldId && f.tableId === spec.match!.tableId)
    )
      return `Choose which field of the match fills ${target.name}`;
    if (v.kind === "field" && !fields.some((f) => f.id === v.fieldId && f.tableId === spec.tableId))
      return `Choose which field fills ${target.name}`;
    if (
      v.kind === "link" &&
      (target.type !== "link" || target.config.tableId !== spec.match!.tableId)
    )
      return `${target.name} is not a link to the matched table`;
    if (target.type === "link" && v.kind !== "link" && v.kind !== "clear")
      return `${target.name} is a link: link it to the match, or clear it`;
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Read-only, SQL-flavoured text for a spec ("Show as query").
 * ------------------------------------------------------------------ */

const ident = (name: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `"${name}"`);

function literal(value: unknown): string {
  if (value === null || value === undefined || value === "") return "''";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return `(${value.map(literal).join(", ")})`;
  if (typeof value === "object") {
    const v = value as { mode?: string; date?: string; days?: number };
    return v.mode ? [v.mode.replace(/_/g, " "), v.date ?? v.days ?? ""].join(" ").trim() : "…";
  }
  return `'${String(value).replace(/'/g, "''")}'`;
}

function filterText(
  filter: FilterGroup | null | undefined,
  table: BaseTable,
  fields: BaseField[],
  nested = false,
): string {
  if (!filter?.conditions?.length) return "";
  const parts = filter.conditions
    .map((c) => {
      if ("conditions" in c) return filterText(c as FilterGroup, table, fields, true);
      const cond = c as FilterCondition;
      const field = fields.find((f) => f.id === cond.fieldId);
      if (!field) return "";
      const name = `${ident(table.name)}.${ident(field.name)}`;
      const label = (OPERATOR_LABELS[cond.operator] ?? cond.operator).toUpperCase();
      const option = (id: unknown) => field.config.options?.find((o) => o.id === id)?.name ?? id;
      const value =
        cond.value === undefined
          ? ""
          : ` ${literal(Array.isArray(cond.value) ? cond.value.map(option) : option(cond.value))}`;
      return `${name} ${label}${value}`;
    })
    .filter(Boolean);
  if (!parts.length) return "";
  const joined = parts.join(filter.op === "or" ? " OR " : " AND ");
  return nested && parts.length > 1 ? `(${joined})` : joined;
}

function conditionText(c: MatchCondition, left: string, right: string): string {
  switch (c.mode) {
    case "equals":
      return `${left} = ${right}`;
    case "trimmed":
      return `trim(${left}) = trim(${right})`;
    case "number":
      return `number(${left}) = number(${right})`;
    case "contains":
      return `lower(${left}) CONTAINS lower(${right})`;
    default:
      return `lower(${left}) = lower(${right})`;
  }
}

export function queryText(
  spec: BaseQuerySpec | BaseFillSpec,
  tables: BaseTable[],
  fields: BaseField[],
  shown: string[] = [],
): string {
  const table = tables.find((t) => t.id === spec.tableId);
  if (!table) return "";
  const other = spec.match ? tables.find((t) => t.id === spec.match!.tableId) : undefined;
  const name = (id: string, t: BaseTable) =>
    `${ident(t.name)}.${ident(fields.find((f) => f.id === id)?.name ?? "?")}`;
  const on =
    spec.match && other
      ? spec.match.on.map((c) => conditionText(c, name(c.left, table), name(c.right, other)))
      : [];
  const where = [filterText(spec.filter, table, fields)];
  if (other) where.push(filterText(spec.match!.filter, other, fields));
  const lines: string[] = [];

  if ("assignments" in spec) {
    lines.push(`UPDATE ${ident(table.name)}`);
    const sets = spec.assignments.map((a) => {
      const target = ident(fields.find((f) => f.id === a.fieldId)?.name ?? "?");
      const v = a.value;
      const value =
        v.kind === "match" && other
          ? name(v.fieldId, other)
          : v.kind === "field"
            ? name(v.fieldId, table)
            : v.kind === "constant"
              ? literal(v.text)
              : v.kind === "link" && other
                ? `LINK(${ident(other.name)})`
                : "NULL";
      return `${target} = ${value}${a.write === "fill_empty" ? " IF EMPTY" : ""}`;
    });
    lines.push(`SET ${sets.join(",\n    ") || "…"}`);
    if (other) lines.push(`FROM ${ident(other.name)}`);
    const all = [...on, ...where].filter(Boolean);
    if (all.length) lines.push(`WHERE ${all.join("\n  AND ")}`);
    if (other)
      lines.push(spec.multiple === "skip" ? "ON MANY MATCHES SKIP" : "ON MANY MATCHES TAKE FIRST");
    return lines.join("\n");
  }

  const columns = [`${ident(table.name)}.*`];
  if (other) for (const id of shown) columns.push(name(id, other));
  lines.push(`SELECT ${columns.join(", ")}`);
  lines.push(`FROM ${ident(table.name)}`);
  if (other) {
    const join = spec.keep === "matched" || spec.keep === "several" ? "JOIN" : "LEFT JOIN";
    lines.push(`${join} ${ident(other.name)} ON ${on.join("\n  AND ") || "…"}`);
  }
  const keep =
    other && spec.keep === "unmatched"
      ? `${ident(other.name)} IS MISSING`
      : other && spec.keep === "several"
        ? `COUNT(${ident(other.name)}) > 1`
        : "";
  const all = [...where, keep].filter(Boolean);
  if (all.length) lines.push(`WHERE ${all.join("\n  AND ")}`);
  if (spec.sorts?.length)
    lines.push(
      `ORDER BY ${spec.sorts.map((s) => `${name(s.fieldId, table)}${s.dir === "desc" ? " DESC" : ""}`).join(", ")}`,
    );
  return lines.join("\n");
}
