import { headerNames } from "@/bases/csv";
import { badRequest, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { run } from "@/server/db/client";
import { getWorkspaceById, isUsable } from "@/server/tenancy/workspaces";
import type { BaseSyncJob } from "../automations/dispatch";
import { MAX_SYNC_ROWS } from "../limits";
import { type OpenBase, getBaseById, openBase } from "../registry";
import { requireTable } from "../structure";
import { IMPORT_CHUNK_ROWS, ingestRows } from "./ingest";
import { type SourceKind, fetchSourceRows } from "./sources";

export type SyncConfig = {
  url: string;
  /** Source column header to field id. */
  mapping: Record<string, string>;
};

export type SyncDTO = {
  id: string;
  tableId: string;
  kind: SourceKind;
  config: SyncConfig;
  keyFieldId: string | null;
  everyHours: number | null;
  lastSyncAt: string | null;
  lastStatus: string | null;
};

type Row = {
  id: string;
  table_id: string;
  kind: SourceKind;
  config: string;
  key_field_id: string | null;
  schedule: string | null;
  last_sync_at: string | null;
  last_status: string | null;
};

const toDTO = (r: Row): SyncDTO => ({
  id: r.id,
  tableId: r.table_id,
  kind: r.kind,
  config: JSON.parse(r.config),
  keyFieldId: r.key_field_id,
  everyHours: r.schedule ? Number(r.schedule) : null,
  lastSyncAt: r.last_sync_at,
  lastStatus: r.last_status,
});

export async function listSyncs(open: OpenBase, tableId?: string): Promise<SyncDTO[]> {
  const rows = await open.store.all<Row>(
    `SELECT * FROM ${open.store.table("_syncs")} ${tableId ? "WHERE table_id = ?" : ""} ORDER BY created_at`,
    tableId ? [tableId] : [],
  );
  return rows.map(toDTO);
}

export async function getSync(open: OpenBase, id: string): Promise<SyncDTO> {
  const row = await open.store.first<Row>(
    `SELECT * FROM ${open.store.table("_syncs")} WHERE id = ?`,
    [id],
  );
  if (!row) throw notFound("Sync not found");
  return toDTO(row);
}

async function schedule(open: OpenBase, id: string, everyHours: number | null) {
  if (everyHours) {
    const next = new Date(Date.now() + everyHours * 3_600_000).toISOString();
    await run(
      `INSERT INTO base_schedules (id, workspace_id, base_id, kind, next_run_at, enabled) VALUES (?, ?, ?, 'sync', ?, 1)
       ON CONFLICT(id) DO UPDATE SET next_run_at = excluded.next_run_at, enabled = 1`,
      [id, open.base.workspaceId, open.base.id, next],
    );
  } else
    await run("DELETE FROM base_schedules WHERE id = ? AND workspace_id = ?", [
      id,
      open.base.workspaceId,
    ]);
}

export async function saveSync(
  open: OpenBase,
  input: {
    id?: string;
    tableId: string;
    kind: SourceKind;
    config: SyncConfig;
    keyFieldId: string | null;
    everyHours: number | null;
  },
): Promise<SyncDTO> {
  requireTable(open, input.tableId);
  for (const fieldId of Object.values(input.config.mapping))
    if (!open.schema.fields.some((f) => f.id === fieldId && f.tableId === input.tableId))
      throw badRequest("The mapping points at a field that is not in this table");
  if (input.keyFieldId && !Object.values(input.config.mapping).includes(input.keyFieldId))
    throw badRequest("The key field must be one of the mapped fields");
  const id = input.id ?? newId();
  await open.store.run(
    `INSERT INTO ${open.store.table("_syncs")} (id, table_id, kind, config, key_field_id, schedule, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET config = excluded.config, key_field_id = excluded.key_field_id, schedule = excluded.schedule`,
    [
      id,
      input.tableId,
      input.kind,
      JSON.stringify(input.config),
      input.keyFieldId,
      input.everyHours ? String(input.everyHours) : null,
      nowIso(),
    ],
  );
  await schedule(open, id, input.everyHours);
  return getSync(open, id);
}

export async function deleteSync(open: OpenBase, id: string): Promise<void> {
  await open.store.run(`DELETE FROM ${open.store.table("_syncs")} WHERE id = ?`, [id]);
  await run("DELETE FROM base_schedules WHERE id = ? AND workspace_id = ?", [
    id,
    open.base.workspaceId,
  ]);
}

/** Pulls the source again and upserts by the key field (or appends without one). */
export async function runSync(
  open: OpenBase,
  id: string,
): Promise<{ created: number; updated: number; skipped: number }> {
  const sync = await getSync(open, id);
  let status = "ok";
  const totals = { created: 0, updated: 0, skipped: 0 };
  try {
    const rows = await fetchSourceRows(sync.kind, sync.config.url, MAX_SYNC_ROWS);
    const header = headerNames(rows[0] ?? []);
    const columns = header.map((h) => sync.config.mapping[h] ?? null);
    if (!columns.some(Boolean))
      throw badRequest("None of the source's columns are mapped any more");
    const body = rows.slice(1);
    for (let i = 0; i < body.length; i += IMPORT_CHUNK_ROWS) {
      const res = await ingestRows(
        open,
        sync.tableId,
        columns,
        body.slice(i, i + IMPORT_CHUNK_ROWS),
        {
          keyFieldId: sync.keyFieldId,
          final: i + IMPORT_CHUNK_ROWS >= body.length,
        },
      );
      totals.created += res.created;
      totals.updated += res.updated;
      totals.skipped += res.skipped;
    }
    status = `ok: ${totals.created} added, ${totals.updated} updated`;
  } catch (error) {
    status = `error: ${(error as Error).message}`.slice(0, 300);
    throw error;
  } finally {
    await open.store.run(
      `UPDATE ${open.store.table("_syncs")} SET last_sync_at = ?, last_status = ? WHERE id = ?`,
      [nowIso(), status, id],
    );
  }
  return totals;
}

export async function handleBaseSyncJob(job: BaseSyncJob): Promise<void> {
  const base = await getBaseById(job.baseId);
  if (!base || base.deletedAt) return;
  const ws = await getWorkspaceById(base.workspaceId);
  if (!ws || !isUsable(ws)) return;
  const open = await openBase(base, "manage", null);
  await runSync(open, job.syncId).catch((e) => console.error("base sync failed", e));
}
