import { all } from "../db/client";
import { chunked, placeholders } from "../db/in-list";

export type UsageTotals = {
  pages: number;
  database_rows: number;
  storage_bytes: number;
  members: number;
  active_1d: number;
  active_30d: number;
};

export type LiveUsage = UsageTotals & { workspace_id: string };

/**
 * The same numbers the daily rollup records, counted now. Used where the rollup has not run
 * yet (a new deployment, a workspace approved today), so the console never shows a blank.
 */
export async function liveUsage(workspaceIds: string[]): Promise<Map<string, LiveUsage>> {
  const out = new Map<string, LiveUsage>();
  const now = Date.now();
  const dayAgo = new Date(now - 86_400_000).toISOString();
  const monthAgo = new Date(now - 30 * 86_400_000).toISOString();
  for (const slice of chunked(workspaceIds, 90))
    for (const row of await all<LiveUsage>(
      `SELECT w.id AS workspace_id,
         (SELECT COUNT(*) FROM pages p WHERE p.workspace_id = w.id AND p.archived = 0 AND p.kind = 'page' AND p.parent_type NOT IN ('database', 'agent')) AS pages,
         (SELECT COUNT(*) FROM pages p WHERE p.workspace_id = w.id AND p.archived = 0 AND p.parent_type = 'database') AS database_rows,
         (SELECT COALESCE(SUM(f.size), 0) FROM files f WHERE f.workspace_id = w.id AND f.kind = 'upload' AND f.status = 'ready') AS storage_bytes,
         (SELECT COUNT(*) FROM workspace_members m WHERE m.workspace_id = w.id AND m.status = 'active' AND m.role <> 'guest') AS members,
         (SELECT COUNT(*) FROM workspace_members m WHERE m.workspace_id = w.id AND m.last_active_at >= ?) AS active_1d,
         (SELECT COUNT(*) FROM workspace_members m WHERE m.workspace_id = w.id AND m.last_active_at >= ?) AS active_30d
       FROM workspace w WHERE w.id IN (${placeholders(slice)})`,
      [dayAgo, monthAgo, ...slice],
    ))
      out.set(row.workspace_id, row);
  return out;
}
