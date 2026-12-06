import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { desc, eq } from "drizzle-orm";
import { webhookFromActivity } from "../../integrations/webhooks";
import { all, db, run } from "../client";
import { activity } from "../schema";

export type ActivityKind =
  | "page.created"
  | "page.moved"
  | "page.renamed"
  | "page.archived"
  | "page.restored"
  | "page.deleted"
  | "page.published"
  | "page.unpublished"
  | "page.locked"
  | "page.icon_changed"
  | "page.cover_changed"
  | "property.changed"
  | "database.schema_changed"
  | "view.created"
  | "view.changed"
  | "view.deleted"
  | "comment.created"
  | "comment.resolved"
  | "comment.reacted"
  | "member.joined"
  | "member.role_changed"
  | "teamspace.created"
  | "teamspace.member_added"
  | "form.submitted"
  | "file.uploaded"
  | "version.restored";

export async function recordActivity(input: {
  actorId: string | null;
  workspaceId?: string | null;
  pageId?: string | null;
  databaseId?: string | null;
  teamspaceId?: string | null;
  kind: ActivityKind | string;
  payload?: Record<string, unknown>;
}): Promise<void> {
  const pageId = input.pageId ?? null;
  const teamspaceId = input.teamspaceId ?? null;
  await run(
    `INSERT INTO activity (id, actor_id, page_id, database_id, teamspace_id, kind, payload_json, created_at, workspace_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, (SELECT workspace_id FROM pages WHERE id = ?), (SELECT workspace_id FROM teamspaces WHERE id = ?)))`,
    [
      newId(),
      input.actorId,
      pageId,
      input.databaseId ?? null,
      teamspaceId,
      input.kind,
      JSON.stringify(input.payload ?? {}),
      nowIso(),
      input.workspaceId ?? null,
      pageId,
      teamspaceId,
    ],
  );
  await webhookFromActivity(input);
  // A cached Map read unless some custom agent listens for page or comment events.
  await (await import("../../ai/agents/events")).agentEventFromActivity(input);
}

export async function pageActivity(pageId: string, limit = 50) {
  return all<any>(
    `SELECT a.*, u.username, u.global_name, u.avatar_url FROM activity a
     LEFT JOIN users u ON u.id = a.actor_id
     WHERE a.page_id = ? ORDER BY a.created_at DESC LIMIT ?`,
    [pageId, limit],
  );
}

export async function workspaceActivity(
  workspaceId: string,
  limit = 100,
  cursor?: string | null,
  cursorId?: string | null,
) {
  // Entries made in the same instant are told apart by id, so paging never skips one.
  const after = cursor
    ? cursorId
      ? " AND (a.created_at < ? OR (a.created_at = ? AND a.id < ?))"
      : " AND a.created_at < ?"
    : "";
  return all<any>(
    `SELECT a.*, u.username, u.global_name, u.avatar_url, p.title AS page_title, p.first_line AS page_first_line, p.icon_json AS page_icon, p.kind AS page_kind
     FROM activity a LEFT JOIN users u ON u.id = a.actor_id
     LEFT JOIN pages p ON p.id = a.page_id AND p.workspace_id = a.workspace_id
     WHERE a.workspace_id = ?${after}
     ORDER BY a.created_at DESC, a.id DESC LIMIT ?`,
    cursor
      ? cursorId
        ? [workspaceId, cursor, cursor, cursorId, limit]
        : [workspaceId, cursor, limit]
      : [workspaceId, limit],
  );
}

export async function propertyHistoryFor(pageId: string, limit = 50) {
  return all<any>(
    `SELECT h.*, u.username, u.global_name, u.avatar_url, pr.name AS property_name, pr.type AS property_type
     FROM property_history h LEFT JOIN users u ON u.id = h.actor_id
     LEFT JOIN properties pr ON pr.id = h.property_id
     WHERE h.page_id = ? ORDER BY h.created_at DESC LIMIT ?`,
    [pageId, limit],
  );
}

export { activity, db, desc, eq };
