import { badRequest, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import type { SessionUser } from "../auth/session";
import { all, first, run } from "../db/client";
import { workspaceOfPage } from "../db/queries/lookup";
import { requirePermission } from "../permissions";
import { prepareOperation } from "./execute";
import type { OperationSpec, SavedOperationDTO } from "./spec";

export const MAX_SAVED_OPERATIONS = 50;

export type OperationRecord = {
  id: string;
  workspace_id: string;
  database_id: string;
  name: string;
  spec_json: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  last_run_at: string | null;
};

export const specOfRecord = (record: OperationRecord): OperationSpec =>
  JSON.parse(record.spec_json) as OperationSpec;

export async function operationScope(
  user: SessionUser,
  databaseId: string,
  level: "view" | "edit",
): Promise<{ workspaceId: string }> {
  await requirePermission(user, databaseId, level);
  const workspaceId = await workspaceOfPage(databaseId);
  const page = await first<{ kind: string }>("SELECT kind FROM pages WHERE id = ?", [databaseId]);
  if (!workspaceId || page?.kind !== "database") throw notFound("This database does not exist");
  return { workspaceId };
}

async function automationIds(
  databaseId: string,
  workspaceId: string,
): Promise<Map<string, string>> {
  const rows = await all<{ id: string; actions_json: string }>(
    "SELECT id, actions_json FROM database_automations WHERE database_id = ? AND workspace_id = ? AND actions_json LIKE '%run_operation%'",
    [databaseId, workspaceId],
  );
  const out = new Map<string, string>();
  for (const r of rows)
    try {
      for (const a of JSON.parse(r.actions_json) as { type: string; operationId?: string }[])
        if (a.type === "run_operation" && a.operationId && !out.has(a.operationId))
          out.set(a.operationId, r.id);
    } catch {}
  return out;
}

const toDTO = (r: OperationRecord, automations: Map<string, string>): SavedOperationDTO => ({
  id: r.id,
  databaseId: r.database_id,
  name: r.name,
  spec: specOfRecord(r),
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  lastRunAt: r.last_run_at,
  automationId: automations.get(r.id) ?? null,
});

export async function listOperations(
  databaseId: string,
  workspaceId: string,
): Promise<SavedOperationDTO[]> {
  const [rows, automations] = await Promise.all([
    all<OperationRecord>(
      "SELECT * FROM data_operations WHERE database_id = ? AND workspace_id = ? ORDER BY created_at",
      [databaseId, workspaceId],
    ),
    automationIds(databaseId, workspaceId),
  ]);
  return rows.map((r) => toDTO(r, automations));
}

export async function getOperation(
  id: string,
  databaseId: string,
  workspaceId: string,
): Promise<OperationRecord | null> {
  return first<OperationRecord>(
    "SELECT * FROM data_operations WHERE id = ? AND database_id = ? AND workspace_id = ?",
    [id, databaseId, workspaceId],
  );
}

export async function operationDTO(record: OperationRecord): Promise<SavedOperationDTO> {
  return toDTO(record, await automationIds(record.database_id, record.workspace_id));
}

export async function saveOperation(
  user: SessionUser,
  databaseId: string,
  workspaceId: string,
  input: { name: string; spec: OperationSpec },
  existing: OperationRecord | null = null,
): Promise<OperationRecord> {
  if (input.spec.databaseId !== databaseId)
    throw badRequest("An operation can only be saved on the database it updates");
  await prepareOperation(user, input.spec);
  const now = nowIso();
  if (existing) {
    await run(
      "UPDATE data_operations SET name = ?, spec_json = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
      [input.name, JSON.stringify(input.spec), now, existing.id, workspaceId],
    );
    return (await getOperation(existing.id, databaseId, workspaceId))!;
  }
  const count = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM data_operations WHERE database_id = ? AND workspace_id = ?",
    [databaseId, workspaceId],
  );
  if ((count?.n ?? 0) >= MAX_SAVED_OPERATIONS)
    throw badRequest(`A database can have at most ${MAX_SAVED_OPERATIONS} saved operations`);
  const id = newId();
  await run(
    `INSERT INTO data_operations (id, workspace_id, database_id, name, spec_json, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, workspaceId, databaseId, input.name, JSON.stringify(input.spec), user.id, now, now],
  );
  return (await getOperation(id, databaseId, workspaceId))!;
}

export async function deleteOperation(record: OperationRecord): Promise<void> {
  await run("DELETE FROM data_operations WHERE id = ? AND workspace_id = ?", [
    record.id,
    record.workspace_id,
  ]);
}
