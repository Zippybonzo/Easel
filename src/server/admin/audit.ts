import { all } from "../db/client";

export type AuditRow = {
  id: string;
  created_at: string;
  actor_user_id: string | null;
  actor_kind: string;
  actor_name: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  workspace_id: string | null;
  workspace_name: string | null;
  reason: string | null;
  metadata_json: string;
};

export type AuditFilter = {
  workspaceId?: string;
  action?: string;
  actorUserId?: string;
  cursor?: string;
  visibleOnly?: boolean;
  limit?: number;
};

export async function listAudit(filter: AuditFilter): Promise<{
  rows: AuditRow[];
  nextCursor: string | null;
}> {
  const limit = Math.min(filter.limit ?? 50, 100);
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.workspaceId) {
    where.push("a.workspace_id = ?");
    params.push(filter.workspaceId);
  }
  if (filter.action) {
    where.push("a.action = ?");
    params.push(filter.action);
  }
  if (filter.actorUserId) {
    where.push("a.actor_user_id = ?");
    params.push(filter.actorUserId);
  }
  if (filter.visibleOnly) where.push("a.visible_to_workspace = 1");
  if (filter.cursor) {
    const [createdAt, id] = filter.cursor.split("|");
    if (createdAt && id) {
      where.push("(a.created_at < ? OR (a.created_at = ? AND a.id < ?))");
      params.push(createdAt, createdAt, id);
    }
  }
  const rows = await all<AuditRow>(
    `SELECT a.id, a.created_at, a.actor_user_id, a.actor_kind, COALESCE(u.global_name, u.username) AS actor_name, a.action,
            a.target_type, a.target_id, a.workspace_id, w.name AS workspace_name, a.reason, a.metadata_json
     FROM admin_audit_log a
     LEFT JOIN users u ON u.id = a.actor_user_id
     LEFT JOIN workspace w ON w.id = a.workspace_id
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY a.created_at DESC, a.id DESC LIMIT ${limit + 1}`,
    params,
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    rows: page,
    nextCursor: rows.length > limit && last ? `${last.created_at}|${last.id}` : null,
  };
}
