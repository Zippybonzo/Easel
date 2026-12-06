import { all } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { listFailures } from "../queue/failures";

export async function listAdminFailures() {
  const failures = await listFailures(null, 100);
  const ids = [...new Set(failures.map((f) => f.workspace_id).filter(Boolean))] as string[];
  const names = new Map<string, string>();
  for (const slice of chunked(ids))
    for (const row of await all<{ id: string; name: string }>(
      `SELECT id, name FROM workspace WHERE id IN (${placeholders(slice)})`,
      slice,
    ))
      names.set(row.id, row.name);
  return failures.map((f) => ({
    id: f.id as string,
    type: f.type as string,
    error: f.error as string | null,
    attempts: f.attempts as number,
    createdAt: f.created_at as string,
    workspaceId: (f.workspace_id ?? null) as string | null,
    workspaceName: f.workspace_id ? (names.get(f.workspace_id) ?? null) : null,
  }));
}
