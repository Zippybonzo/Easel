import type { FilterGroup, RecordDTO } from "@/bases/types";
import { badRequest } from "@/lib/errors";
import { emitWrite, needsBefore } from "./events";
import { RESYNC_THRESHOLD, publishBaseDelta } from "./publish";
import {
  createRecords,
  deleteWhere,
  getRecords,
  selectionIds,
  updateRecords,
  updateWhere,
} from "./records";
import { validateRefs } from "./refs";
import type { OpenBase } from "./registry";
import { requireWritable } from "./restrictions";

/** Writes that people make through the API: validated, then announced to automations. */
export async function createAndEmit(
  open: OpenBase,
  tableId: string,
  rows: Record<string, unknown>[],
  options: { quiet?: boolean; depth?: number; silent?: boolean } = {},
): Promise<RecordDTO[]> {
  await validateRefs(open, tableId, rows);
  const ids = await createRecords(open, tableId, rows, { actorId: open.userId });
  await emitWrite(open, {
    tableId,
    kind: "created",
    ids,
    quiet: options.quiet,
    depth: options.depth,
    silent: options.silent,
  });
  return ids.length <= 500 ? getRecords(open, tableId, ids) : [];
}

export async function updateAndEmit(
  open: OpenBase,
  tableId: string,
  updates: { id: number; cells: Record<string, unknown> }[],
): Promise<RecordDTO[]> {
  await validateRefs(
    open,
    tableId,
    updates.map((u) => u.cells),
  );
  const ids = updates.map((u) => u.id);
  const before = (await needsBefore(open, tableId))
    ? new Map((await getRecords(open, tableId, ids)).map((r) => [r.id, r]))
    : undefined;
  const res = await updateRecords(open, tableId, updates, { actorId: open.userId });
  await emitWrite(open, { tableId, kind: "updated", ids, fieldIds: res.fieldIds, before });
  return getRecords(open, tableId, ids);
}

export type Selection = {
  ids?: number[];
  all?: { filter?: FilterGroup | null; search?: string; exceptIds?: number[] };
};

function selectionInput(tableId: string, selection: Selection) {
  if (selection.all)
    return {
      tableId,
      filter: selection.all.filter ?? null,
      search: selection.all.search,
      exceptIds: selection.all.exceptIds,
    };
  if (!selection.ids?.length) throw badRequest("Nothing is selected");
  return { tableId, ids: selection.ids };
}

export async function bulkUpdate(
  open: OpenBase,
  tableId: string,
  selection: Selection,
  cells: Record<string, unknown>,
): Promise<number> {
  await validateRefs(open, tableId, [cells]);
  const input = selectionInput(tableId, selection);
  const watch = await needsBefore(open, tableId);
  const ids = await selectionIds(open, input, 500);
  const before = watch
    ? new Map((await getRecords(open, tableId, ids)).map((r) => [r.id, r]))
    : undefined;
  const hasLinks = Object.keys(cells).some(
    (id) => open.schema.fields.find((f) => f.id === id)?.type === "link",
  );
  let changed: number;
  if (hasLinks) {
    const all = await selectionIds(open, input, 5000);
    const res = await updateRecords(
      open,
      tableId,
      all.map((id) => ({ id, cells })),
      { actorId: open.userId },
    );
    changed = res.ids.length;
  } else changed = await updateWhere(open, input, cells, { actorId: open.userId });
  await emitWrite(open, { tableId, kind: "updated", ids, fieldIds: Object.keys(cells), before });
  return changed;
}

export async function bulkDelete(
  open: OpenBase,
  tableId: string,
  selection: Selection,
): Promise<number> {
  if (selection.ids?.length) requireWritable(open.records, tableId, selection.ids);
  const count = await deleteWhere(open, selectionInput(tableId, selection));
  if (selection.ids?.length && selection.ids.length <= RESYNC_THRESHOLD)
    publishBaseDelta(open.base.id, open.userId, {
      scope: tableId,
      kind: "delete",
      ids: selection.ids.map(String),
    });
  else publishBaseDelta(open.base.id, open.userId, { scope: tableId, kind: "resync" });
  return count;
}
