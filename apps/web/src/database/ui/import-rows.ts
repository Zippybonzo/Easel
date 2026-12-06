"use client";

import { parseDelimited } from "@/bases/csv";
import { apiDelete, apiPatch, apiPost } from "@/lib/fetcher";
import { inlineToPlain } from "@/lib/rich-text";
import type { DatabaseStore } from "../store";
import type { PropertyDTO } from "../types";
import { type GridTextCtx, planPaste } from "../views/table/paste";
import { isNewColumn, planColumns } from "../views/table/paste-columns";
import { deleteRows } from "./row-operations";
import { allRowsLoaded } from "./suggest";

/** Rows one file adds at most; the rest of a bigger file is left out (and said so). */
export const IMPORT_ROW_LIMIT = 2000;

export const isTableFile = (file: { name: string; type: string }) =>
  /\.(csv|tsv|txt)$/i.test(file.name) ||
  ["text/csv", "text/tab-separated-values", "application/vnd.ms-excel"].includes(file.type);

export type ImportedRows = {
  rows: number;
  properties: number;
  skipped: number;
  /** Lines past the limit that weren't added. */
  leftOut: number;
  undo: () => Promise<void>;
};

/**
 * Adds a CSV file's lines to the database as new rows, as Notion's "Merge with CSV" does: its
 * header lines columns up with properties by name, the first column (or the one named after
 * the title) is the title, and a column the database doesn't have becomes a new property
 * typed from its values. A fresh table's "Name" takes the file's first header. `undo`
 * takes the rows, the new properties and the rename back.
 */
export async function importRows(
  store: DatabaseStore,
  text: string,
  ctx: GridTextCtx,
): Promise<ImportedRows | null> {
  const database = store.database;
  const title = database?.properties.find((p) => p.type === "title");
  if (!database || !title) return null;
  const matrix = parseDelimited(text);
  if (matrix.length < 2) return null;
  const blank = (row: { title: string; values: Record<string, unknown> }) =>
    !row.title.trim() && !inlineToPlain(row.values[title.id]).trim();
  const loaded = store.groups ? store.groups.flatMap((g) => g.rows ?? []) : store.rows;
  const fresh =
    allRowsLoaded({
      layout: store.view?.layout,
      filter: store.localState.filter ?? store.view?.filter,
      search: store.localState.search,
      result: store.result,
    }) && loaded.every(blank);
  const columns = planColumns({
    matrix,
    anchorCol: 0,
    visible: [title],
    all: database.properties,
    append: true,
    fresh,
    header: true,
    ctx,
  });

  const made: PropertyDTO[] = [];
  const lane: (PropertyDTO | undefined)[] = [];
  const dropProperties = async () => {
    for (const property of made) await apiDelete(`/api/properties/${property.id}`).catch(() => {});
  };
  try {
    const wanted = columns.targets.filter(isNewColumn);
    const { properties: newProps } = wanted.length
      ? await apiPost<{ properties: PropertyDTO[] }>(
          `/api/databases/${database.pageId}/properties`,
          { properties: wanted },
        )
      : { properties: [] };
    made.push(...newProps);
    let next = 0;
    for (const target of columns.targets)
      lane.push(isNewColumn(target) ? newProps[next++] : (target ?? undefined));
    const plan = planPaste({
      matrix: columns.body,
      anchor: { r: 0, c: 0 },
      rowIds: [],
      properties: lane,
      ctx,
      maxNewRows: IMPORT_ROW_LIMIT,
    });
    const { created } = await store.writeCells([], plan.creates);
    let renamed = false;
    if (columns.titleName) {
      try {
        await apiPatch(`/api/properties/${title.id}`, { name: columns.titleName });
        renamed = true;
      } catch {}
    }
    if (made.length || renamed) void store.refresh();
    const ids = created.map((r) => r.id);
    return {
      rows: created.length,
      properties: made.length,
      skipped: plan.skipped,
      leftOut: Math.max(0, columns.body.length - IMPORT_ROW_LIMIT),
      undo: async () => {
        if (ids.length) await deleteRows(database.pageId, ids);
        await dropProperties();
        if (renamed) await apiPatch(`/api/properties/${title.id}`, { name: title.name });
        await store.refresh();
      },
    };
  } catch (e) {
    await dropProperties();
    if (made.length) void store.refresh();
    throw e;
  }
}

/** "Imported 12 rows · 3 new properties": what an import did, for its toast. */
export function importSummary(result: ImportedRows): string {
  const notes = [
    result.properties
      ? `${result.properties} new ${result.properties === 1 ? "property" : "properties"}`
      : "",
    result.skipped ? `${result.skipped} skipped` : "",
    result.leftOut ? `${result.leftOut} more rows left out` : "",
  ].filter(Boolean);
  return `Imported ${result.rows} ${result.rows === 1 ? "row" : "rows"}${notes.length ? ` · ${notes.join(" · ")}` : ""}`;
}
