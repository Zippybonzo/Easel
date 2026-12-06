import type { RowDTO } from "@/database/types";
import { MAX_DELTA_ROWS, publishDatabaseDelta } from "./publish";

/** A new row travels whole; peers that have not loaded it yet can place it themselves. */
export const fullRecord = (row: RowDTO) => ({ ...row, full: true as const });

/** An edited row travels as its changed cells only (plus the few row fields they affect). */
export function changedRecord(row: RowDTO, propertyIds: string[]) {
  const values: Record<string, unknown> = {};
  for (const id of propertyIds) if (id in row.values) values[id] = row.values[id];
  return {
    id: row.id,
    title: row.title,
    icon: row.icon ?? null,
    values,
    lastEditedAt: row.lastEditedAt ?? null,
    lastEditedBy: row.lastEditedBy ?? null,
  };
}

export function publishRowsUpserted(
  actorId: string | null,
  databaseId: string,
  records: { id: string; [k: string]: unknown }[],
): void {
  if (!records.length) return;
  if (records.length > MAX_DELTA_ROWS) publishResync(actorId, databaseId);
  else publishDatabaseDelta(actorId, databaseId, { kind: "upsert", records });
}

export const publishRowsDeleted = (actorId: string | null, databaseId: string, ids: string[]) =>
  ids.length > MAX_DELTA_ROWS
    ? publishResync(actorId, databaseId)
    : ids.length && publishDatabaseDelta(actorId, databaseId, { kind: "delete", ids });

export const publishResync = (actorId: string | null, databaseId: string) =>
  publishDatabaseDelta(actorId, databaseId, { kind: "resync" });

/** Properties, options, sources and settings: peers reload the schema (and their rows). */
export const publishSchemaChanged = (actorId: string | null, databaseId: string) =>
  publishDatabaseDelta(actorId, databaseId, { kind: "schema" });

/** View definitions (filters, sorts, layout, order): peers reload the schema. */
export const publishViewsChanged = (actorId: string | null, databaseId: string) =>
  publishDatabaseDelta(actorId, databaseId, { kind: "views" });

/** Publish rows whose values are computed after the write (formulas, rollups). */
export function publishRowsLazily(
  actorId: string | null,
  databaseId: string,
  build: () => Promise<{ id: string; [k: string]: unknown }[]>,
): void {
  publishDatabaseDelta(actorId, databaseId, async () => {
    const records = await build();
    if (!records.length) return null;
    return records.length > MAX_DELTA_ROWS ? { kind: "resync" } : { kind: "upsert", records };
  });
}
