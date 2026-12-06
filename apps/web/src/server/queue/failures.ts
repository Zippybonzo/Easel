import { all, first, run } from "../db/client";
import { enqueue } from "./producer";
import type { Job } from "./types";

export async function listFailures(workspaceId: string | null, limit = 100) {
  if (workspaceId === null)
    return all<any>("SELECT * FROM job_failures ORDER BY created_at DESC LIMIT ?", [limit]);
  return all<any>(
    "SELECT * FROM job_failures WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?",
    [workspaceId, limit],
  );
}

export async function retryFailure(id: string, workspaceId: string | null): Promise<boolean> {
  const rows = await all<{ payload_json: string }>(
    workspaceId === null
      ? "SELECT payload_json FROM job_failures WHERE id = ?"
      : "SELECT payload_json FROM job_failures WHERE id = ? AND workspace_id = ?",
    workspaceId === null ? [id] : [id, workspaceId],
  );
  if (!rows.length) return false;
  const payload = rows[0]!.payload_json;
  await enqueue((typeof payload === "string" ? JSON.parse(payload) : payload) as Job);
  await run("DELETE FROM job_failures WHERE id = ?", [id]);
  return true;
}

const idOf = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

export async function jobWorkspaceId(job: Job): Promise<string | null> {
  const payload = job as unknown as Record<string, unknown>;
  const direct = idOf(payload.workspaceId);
  if (direct) return direct;
  const lookups: [unknown, string][] = [
    [payload.pageId, "SELECT workspace_id FROM pages WHERE id = ?"],
    [payload.databaseId, "SELECT workspace_id FROM pages WHERE id = ?"],
    [payload.targetId, "SELECT workspace_id FROM pages WHERE id = ?"],
    [payload.fileId, "SELECT workspace_id FROM files WHERE id = ?"],
    [payload.accountId, "SELECT workspace_id FROM mail_accounts WHERE id = ?"],
    [payload.threadId, "SELECT workspace_id FROM mail_threads WHERE id = ?"],
    [payload.importJobId, "SELECT workspace_id FROM import_jobs WHERE id = ?"],
    [
      payload.formViewId,
      "SELECT p.workspace_id FROM views v JOIN pages p ON p.id = v.database_id WHERE v.id = ?",
    ],
  ];
  for (const [value, sql] of lookups) {
    const id = idOf(value);
    if (!id) continue;
    const row = await first<{ workspace_id: string | null }>(sql, [id]);
    if (row?.workspace_id) return row.workspace_id;
  }
  return null;
}
