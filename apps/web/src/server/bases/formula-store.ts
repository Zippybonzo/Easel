import type { BaseField } from "@/bases/types";
import { waitUntil } from "@/server/cf";
import type { FType } from "@/server/formulas";
import { enqueue } from "@/server/queue/producer";
import { columnName, junctionName, quoteColumn, tableName } from "./ident";
import type { OpenBase } from "./registry";
import { fieldsOf } from "./schema";
import type { Statement } from "./store";

/**
 * Formula results are worked out when a record is read, which is always current but leaves
 * SQL nothing to filter, sort, group or total by. So each formula field also keeps its last
 * result in a column of its own (`c_<fieldId>`, like any stored field). Reads never use that
 * copy for display; queries use it for everything else. It is refreshed:
 *
 * - for the records a write touched, before the write is announced;
 * - for records in other tables that link to them (their lookups and rollups feed formulas);
 * - for the whole table when its fields change.
 *
 * A formula that reads the clock (`now()`, `today()`) therefore filters and sorts by its value
 * as of the record's last change, while the value shown is always current.
 */

export type FormulaKind = "number" | "text" | "checkbox" | "date";

/** How a formula's result filters and sorts, from the type its expression compiles to. */
export function formulaKind(type: FType): FormulaKind {
  if (type.k === "number") return "number";
  if (type.k === "boolean") return "checkbox";
  if (type.k === "date") return "date";
  return "text";
}

/** A formula result as the scalar its column holds. Errors and empties store nothing. */
export function storedFormulaValue(value: unknown): number | string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    const parts = value.map((v) => storedFormulaValue(v)).filter((v) => v !== null);
    return parts.length ? parts.join(", ") : null;
  }
  return null;
}

const formulaFields = (open: OpenBase, tableId: string): BaseField[] =>
  fieldsOf(open.schema, tableId).filter((f) => f.type === "formula" && f.config.expression);

export const hasFormulas = (open: OpenBase, tableId: string) =>
  formulaFields(open, tableId).length > 0;

const CHUNK = 200;

/** Refreshes the stored results of these records; writes only the ones that changed. */
export async function recomputeFormulas(
  open: OpenBase,
  tableId: string,
  ids: number[],
): Promise<void> {
  const formulas = formulaFields(open, tableId);
  if (!formulas.length || !ids.length) return;
  const { getRecords } = await import("./records");
  const t = open.store.table(tableName(tableId));
  const columns = formulas.map((f) => quoteColumn(columnName(f.id)));
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const [records, stored] = await Promise.all([
      getRecords(open, tableId, chunk),
      open.store.all<Record<string, unknown>>(
        `SELECT "id", ${columns.join(", ")} FROM ${t} WHERE "id" IN (SELECT value FROM json_each(?))`,
        [JSON.stringify(chunk)],
      ),
    ]);
    const before = new Map(stored.map((row) => [Number(row.id), row]));
    const statements: Statement[] = [];
    for (const record of records) {
      const old = before.get(record.id);
      const sets: string[] = [];
      const params: unknown[] = [];
      formulas.forEach((f) => {
        const next = storedFormulaValue(record.cells[f.id]);
        const previous = old?.[columnName(f.id)] ?? null;
        if (next === previous) return;
        sets.push(`${quoteColumn(columnName(f.id))} = ?`);
        params.push(next);
      });
      if (sets.length)
        statements.push({
          sql: `UPDATE ${t} SET ${sets.join(", ")} WHERE "id" = ?`,
          params: [...params, record.id],
        });
    }
    for (let s = 0; s < statements.length; s += 50)
      await open.store.batch(statements.slice(s, s + 50));
  }
}

/**
 * Records elsewhere whose formulas may read these records through a link: a lookup, rollup or
 * count of the changed table feeding a formula in the linking table. One hop, which is what a
 * formula can see directly.
 */
export async function recomputeDependents(
  open: OpenBase,
  tableId: string,
  ids: number[],
): Promise<void> {
  if (!ids.length) return;
  for (const link of open.schema.fields) {
    if (link.type !== "link" || link.config.tableId !== tableId || link.tableId === tableId)
      continue;
    if (!hasFormulas(open, link.tableId) || !link.config.junction) continue;
    if (ids.length > 500) {
      await scheduleTableRecompute(open, link.tableId);
      continue;
    }
    const mine = link.config.side === "b" ? "b" : "a";
    const other = mine === "a" ? "b" : "a";
    const rows = await open.store.all<{ id: number }>(
      `SELECT DISTINCT "${mine}" AS id FROM ${open.store.table(junctionName(link.config.junction))} WHERE "${other}" IN (SELECT value FROM json_each(?)) LIMIT 2001`,
      [JSON.stringify(ids)],
    );
    if (rows.length > 2000) await scheduleTableRecompute(open, link.tableId);
    else
      await recomputeFormulas(
        open,
        link.tableId,
        rows.map((r) => Number(r.id)),
      );
  }
}

/** After a write: this table's touched records, then the records that read them. */
export async function refreshFormulasAfterWrite(
  open: OpenBase,
  tableId: string,
  ids: number[],
): Promise<void> {
  try {
    if (hasFormulas(open, tableId)) {
      if (ids.length > 2000) await scheduleTableRecompute(open, tableId);
      else await recomputeFormulas(open, tableId, ids);
    }
    await recomputeDependents(open, tableId, ids);
  } catch (error) {
    // A stale stored result only affects filtering and sorting; the write itself stands.
    console.error("base formula refresh failed", error);
  }
}

export type BaseFormulasJob = {
  type: "base_formulas";
  baseId: string;
  tableId: string;
  /** Resume after this record id. */
  after?: number;
};

const PAGE = 500;
/** Records refreshed per job before it hands over to the next, to stay inside one invocation. */
const PER_JOB = 10_000;

/** Refreshes a whole table, a page at a time; returns the id to resume after, or null. */
export async function recomputeTable(
  open: OpenBase,
  tableId: string,
  after = 0,
  limit = PER_JOB,
): Promise<number | null> {
  if (!hasFormulas(open, tableId)) return null;
  const t = open.store.table(tableName(tableId));
  let cursor = after;
  for (let done = 0; done < limit; done += PAGE) {
    const rows = await open.store.all<{ id: number }>(
      `SELECT "id" FROM ${t} WHERE "id" > ? ORDER BY "id" LIMIT ${PAGE}`,
      [cursor],
    );
    if (!rows.length) return null;
    const ids = rows.map((r) => Number(r.id));
    await recomputeFormulas(open, tableId, ids);
    cursor = ids[ids.length - 1]!;
    if (rows.length < PAGE) return null;
  }
  return cursor;
}

/**
 * After a change to the table's fields: a small table is refreshed before the request
 * returns, so a filter on a new formula works at once; a large one finishes in the background.
 */
export async function refreshTableSoon(open: OpenBase, tableId: string): Promise<void> {
  try {
    const next = await recomputeTable(open, tableId, 0, 2000);
    if (next !== null) await scheduleTableRecompute(open, tableId, next);
  } catch (error) {
    console.error("base formula refresh failed", error);
  }
}

/** `next dev` has no queue consumer; there the job runs behind the current request. */
const inline = () => process.env.NODE_ENV !== "production";

export async function scheduleTableRecompute(
  open: OpenBase,
  tableId: string,
  after?: number,
): Promise<void> {
  if (!hasFormulas(open, tableId)) return;
  const job: BaseFormulasJob = { type: "base_formulas", baseId: open.base.id, tableId, after };
  if (inline()) {
    waitUntil(handleBaseFormulasJob(job).catch((e) => console.error("base formulas", e)));
    return;
  }
  await enqueue(job);
}

export async function handleBaseFormulasJob(job: BaseFormulasJob): Promise<void> {
  const { getBaseById, openBase } = await import("./registry");
  const base = await getBaseById(job.baseId);
  if (!base || base.deletedAt) return;
  const open = await openBase(base, "manage", null);
  if (!open.schema.tables.some((t) => t.id === job.tableId)) return;
  const next = await recomputeTable(open, job.tableId, job.after ?? 0);
  if (next !== null) await scheduleTableRecompute(open, job.tableId, next);
}
