import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { desc, eq } from "drizzle-orm";
import { all, db } from "../client";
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
  pageId?: string | null;
  databaseId?: string | null;
  teamspaceId?: string | null;
  kind: ActivityKind | string;
  payload?: Record<string, unknown>;
}): Promise<void> {
  await db()
    .insert(activity)
    .values({
      id: newId(),
      actorId: input.actorId,
      pageId: input.pageId ?? null,
      databaseId: input.databaseId ?? null,
      teamspaceId: input.teamspaceId ?? null,
      kind: input.kind,
      payloadJson: input.payload ?? {},
      createdAt: nowIso(),
    });
}

export async function pageActivity(pageId: string, limit = 50) {
  return all<any>(
    `SELECT a.*, u.username, u.global_name, u.avatar_url FROM activity a
     LEFT JOIN users u ON u.id = a.actor_id
     WHERE a.page_id = ? ORDER BY a.created_at DESC LIMIT ?`,
    [pageId, limit],
  );
}

export async function workspaceActivity(limit = 100, cursor?: string | null) {
  return all<any>(
    `SELECT a.*, u.username, u.global_name, u.avatar_url, p.title AS page_title, p.icon_json AS page_icon
     FROM activity a LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN pages p ON p.id = a.page_id
     WHERE (? IS NULL OR a.created_at < ?) ORDER BY a.created_at DESC LIMIT ?`,
    [cursor ?? null, cursor ?? null, limit],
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
