import { all } from "../db/client";
import { LIKE_ESCAPE, likeContains } from "../db/like";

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
  /** What the entry is about: a user, workspace or request id. */
  targetId?: string;
  /** Words in the reason, the action, the workspace's name or the actor's name. */
  q?: string;
  /** Days, as YYYY-MM-DD (UTC), both ends included. */
  from?: string;
  to?: string;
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
  if (filter.targetId) {
    where.push("a.target_id = ?");
    params.push(filter.targetId);
  }
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (filter.from && day.test(filter.from)) {
    where.push("a.created_at >= ?");
    params.push(`${filter.from}T00:00:00.000Z`);
  }
  if (filter.to && day.test(filter.to)) {
    // Up to the end of that day.
    where.push("a.created_at < ?");
    params.push(new Date(Date.parse(`${filter.to}T00:00:00.000Z`) + 86_400_000).toISOString());
  }
  const term = filter.q?.trim();
  if (term) {
    const like = likeContains(term);
    where.push(
      `(a.reason LIKE ? ${LIKE_ESCAPE} OR a.action LIKE ? ${LIKE_ESCAPE} OR w.name LIKE ? ${LIKE_ESCAPE}
        OR u.username LIKE ? ${LIKE_ESCAPE} OR u.global_name LIKE ? ${LIKE_ESCAPE} OR a.target_id = ?)`,
    );
    params.push(like, like, like, like, like, term);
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

/** Everyone who has acted in the log, for its actor filter. */
export async function listAuditActors(): Promise<{ id: string; name: string }[]> {
  return all<{ id: string; name: string }>(
    `SELECT u.id, COALESCE(u.global_name, u.username) AS name
     FROM users u
     WHERE u.id IN (SELECT DISTINCT actor_user_id FROM admin_audit_log WHERE actor_user_id IS NOT NULL)
     ORDER BY name LIMIT 200`,
  );
}

/** Names for ids the log's filters carry in the address (a workspace or a person), if known. */
export async function auditFilterNames(ids: {
  workspaceId?: string;
  targetId?: string;
}): Promise<{ workspace: string | null; target: string | null }> {
  const workspace = ids.workspaceId
    ? await all<{ name: string }>("SELECT name FROM workspace WHERE id = ?", [ids.workspaceId])
    : [];
  let target: string | null = null;
  if (ids.targetId) {
    const person = await all<{ name: string }>(
      "SELECT COALESCE(global_name, username) AS name FROM users WHERE id = ?",
      [ids.targetId],
    );
    const space = person.length
      ? []
      : await all<{ name: string }>("SELECT name FROM workspace WHERE id = ?", [ids.targetId]);
    target = person[0]?.name ?? space[0]?.name ?? null;
  }
  return { workspace: workspace[0]?.name ?? null, target };
}
