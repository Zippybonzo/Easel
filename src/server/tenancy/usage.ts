import { nowIso } from "@/lib/time";
import { run } from "../db/client";

export async function rollupUsage(day: string): Promise<void> {
  const dayStart = `${day}T00:00:00.000Z`;
  const monthAgo = new Date(new Date(dayStart).getTime() - 29 * 86_400_000).toISOString();
  await run(
    `INSERT OR REPLACE INTO workspace_usage_daily
       (workspace_id, day, pages, databases, database_rows, files, storage_bytes, doc_bytes,
        members, guests, active_1d, active_30d, edits, created_at)
     SELECT w.id, ?1,
       (SELECT COUNT(*) FROM pages p WHERE p.workspace_id = w.id AND p.archived = 0 AND p.kind = 'page' AND p.parent_type NOT IN ('database', 'agent')),
       (SELECT COUNT(*) FROM pages p WHERE p.workspace_id = w.id AND p.archived = 0 AND p.kind = 'database'),
       (SELECT COUNT(*) FROM pages p WHERE p.workspace_id = w.id AND p.archived = 0 AND p.parent_type = 'database'),
       (SELECT COUNT(*) FROM files f WHERE f.workspace_id = w.id AND f.kind = 'upload' AND f.status = 'ready'),
       (SELECT COALESCE(SUM(f.size), 0) FROM files f WHERE f.workspace_id = w.id AND f.kind = 'upload' AND f.status = 'ready'),
       (SELECT COALESCE(SUM(COALESCE(LENGTH(d.yjs_state), 0) + COALESCE(LENGTH(d.snapshot_json), 0)), 0)
          FROM page_documents d JOIN pages p ON p.id = d.page_id WHERE p.workspace_id = w.id),
       (SELECT COUNT(*) FROM workspace_members m WHERE m.workspace_id = w.id AND m.status = 'active' AND m.role <> 'guest'),
       (SELECT COUNT(*) FROM workspace_members m WHERE m.workspace_id = w.id AND m.status = 'active' AND m.role = 'guest'),
       (SELECT COUNT(*) FROM workspace_members m WHERE m.workspace_id = w.id AND m.last_active_at >= ?2),
       (SELECT COUNT(*) FROM workspace_members m WHERE m.workspace_id = w.id AND m.last_active_at >= ?3),
       (SELECT COUNT(*) FROM activity a WHERE a.workspace_id = w.id AND a.created_at >= ?2),
       ?4
     FROM workspace w WHERE w.status <> 'deleted'`,
    [day, dayStart, monthAgo, nowIso()],
  );
}

export const usageDayFor = (at: Date): string =>
  new Date(at.getTime() - 86_400_000).toISOString().slice(0, 10);
