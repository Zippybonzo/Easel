import { all, run } from "../db/client";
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

export async function retryFailure(id: string): Promise<void> {
  const rows = await all<{ payload_json: string }>(
    "SELECT payload_json FROM job_failures WHERE id = ?",
    [id],
  );
  if (!rows.length) return;
  const payload = rows[0]!.payload_json;
  await enqueue((typeof payload === "string" ? JSON.parse(payload) : payload) as Job);
  await run("DELETE FROM job_failures WHERE id = ?", [id]);
}
