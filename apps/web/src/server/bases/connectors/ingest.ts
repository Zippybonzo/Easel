import type { BaseField, SelectOption } from "@/bases/types";
import { STORED_TYPES } from "@/bases/types";
import { parseText } from "@/bases/values";
import { badRequest } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { workspaceMembers } from "../automations/people";
import { columnName, quoteColumn, tableName } from "../ident";
import { publishBaseDelta } from "../publish";
import { createRecords, updateRecords } from "../records";
import { type OpenBase, bumpBaseRevision } from "../registry";
import { invalidateSchema, loadSchema } from "../schema";
import { nextOptionColor } from "../structure";

export const IMPORT_CHUNK_ROWS = 2000;

const lastResync = new Map<string, number>();

/** A long import tells peers to refetch every few seconds and once at the end, not per chunk. */
function shouldResync(key: string, final: boolean): boolean {
  const now = Date.now();
  if (!final && now - (lastResync.get(key) ?? 0) < 5000) return false;
  lastResync.set(key, now);
  if (lastResync.size > 1000) lastResync.clear();
  return true;
}

export type IngestResult = { created: number; updated: number; skipped: number; errors: string[] };

/**
 * Appends (or, with a key field, upserts) rows of text cells into a table. Values are
 * parsed per field type; unknown select options are created on the fly.
 */
export async function ingestRows(
  open: OpenBase,
  tableId: string,
  columns: (string | null)[],
  rows: string[][],
  options: { keyFieldId?: string | null; final?: boolean } = {},
): Promise<IngestResult> {
  if (rows.length > IMPORT_CHUNK_ROWS)
    throw badRequest(`Send at most ${IMPORT_CHUNK_ROWS} rows at a time`);
  const fields = columns.map((id) =>
    id ? (open.schema.fields.find((f) => f.id === id && f.tableId === tableId) ?? null) : null,
  );
  for (const [i, f] of fields.entries()) {
    if (!columns[i]) continue;
    if (!f) throw badRequest("A column is mapped to a field this table no longer has");
    if (!STORED_TYPES.has(f.type))
      throw badRequest(`"${f.name}" is a computed field and cannot be imported into`);
  }

  const optionsAdded = new Map<string, SelectOption[]>();
  const working = new Map<string, BaseField>();
  for (const f of fields)
    if (f)
      working.set(f.id, { ...f, config: { ...f.config, options: [...(f.config.options ?? [])] } });
  const addOption = (field: BaseField, name: string): SelectOption | null => {
    const target = working.get(field.id)!;
    const list = target.config.options!;
    if (list.length >= 500) return null;
    const option = { id: newId(), name: name.slice(0, 200), color: nextOptionColor(list.length) };
    list.push(option);
    optionsAdded.set(field.id, list);
    return option;
  };
  const needsPeople = fields.some((f) => f?.type === "user");
  const members = needsPeople ? await workspaceMembers(open.base.workspaceId) : [];
  const user = (text: string) => {
    const lower = text.trim().toLowerCase();
    return (
      members.find((m) => m.name.toLowerCase() === lower || m.username.toLowerCase() === lower)
        ?.id ?? null
    );
  };

  const errors: string[] = [];
  let skipped = 0;
  const cellsList: Record<string, unknown>[] = [];
  for (const [r, row] of rows.entries()) {
    const cells: Record<string, unknown> = {};
    let any = false;
    for (let c = 0; c < columns.length; c++) {
      const field = fields[c] ? working.get(fields[c]!.id)! : null;
      if (!field) continue;
      const text = String(row[c] ?? "");
      const value = parseText(field, text, { addOption, user });
      if (value === undefined) continue;
      if (value === null && text.trim() && field.type !== "checkbox") {
        if (errors.length < 20)
          errors.push(
            `Row ${r + 1}: "${text.slice(0, 40)}" is not a valid ${field.type.replace("_", " ")} for ${field.name}`,
          );
        continue;
      }
      cells[field.id] = value;
      if (value !== null && value !== false && !(Array.isArray(value) && !value.length)) any = true;
    }
    if (!any) {
      skipped++;
      continue;
    }
    cellsList.push(cells);
  }

  if (optionsAdded.size) {
    const statements = [...optionsAdded].map(([fieldId, list]) => {
      const field = working.get(fieldId)!;
      return {
        sql: `UPDATE ${open.store.table("_fields")} SET config = ? WHERE id = ?`,
        params: [JSON.stringify({ ...field.config, options: list }), fieldId],
      };
    });
    await open.store.batch(statements);
    invalidateSchema(open.base.id);
    // New select options are a structure change other isolates must see too.
    open.base.updatedAt = await bumpBaseRevision(open.base);
    open.schema = await loadSchema(open.base.id, open.store, open.base.updatedAt);
  }

  let updated = 0;
  let toCreate = cellsList;
  const keyField = options.keyFieldId ? working.get(options.keyFieldId) : null;
  if (keyField) {
    const keys = cellsList
      .map((c) => c[keyField.id])
      .filter((v) => v !== null && v !== undefined && v !== "");
    const existing = new Map<string, number>();
    for (let i = 0; i < keys.length; i += 500) {
      const chunk = keys
        .slice(i, i + 500)
        .map((k) => (typeof k === "object" ? JSON.stringify(k) : k));
      const rowsFound = await open.store.all<{ id: number; k: unknown }>(
        `SELECT "id" AS id, ${quoteColumn(columnName(keyField.id))} AS k FROM ${open.store.table(tableName(tableId))} WHERE ${quoteColumn(columnName(keyField.id))} IN (SELECT value FROM json_each(?))`,
        [JSON.stringify(chunk)],
      );
      for (const row of rowsFound) existing.set(String(row.k), Number(row.id));
    }
    const updates: { id: number; cells: Record<string, unknown> }[] = [];
    toCreate = [];
    for (const cells of cellsList) {
      const key = cells[keyField.id];
      const id = key === null || key === undefined ? undefined : existing.get(String(key));
      if (id) updates.push({ id, cells });
      else toCreate.push(cells);
    }
    for (let i = 0; i < updates.length; i += 500) {
      await updateRecords(open, tableId, updates.slice(i, i + 500), { actorId: open.userId });
    }
    updated = updates.length;
  }
  const ids = await createRecords(open, tableId, toCreate, { actorId: open.userId });
  if ((ids.length || updated) && shouldResync(`${open.base.id}:${tableId}`, !!options.final))
    publishBaseDelta(open.base.id, open.userId, { scope: tableId, kind: "resync" });
  return { created: ids.length, updated, skipped, errors };
}
