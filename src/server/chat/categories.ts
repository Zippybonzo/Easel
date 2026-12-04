import { CHAT_CATEGORIES_MAX, CHAT_CATEGORY_NAME_MAX, type ChatCategory } from "@/lib/chat/types";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { all, first, raw } from "../db/client";
import { roleAtLeast } from "../tenancy/membership";
import type { ChatCtx } from "./access";
import { later, liveMembers, publishRoomsChanged } from "./realtime";

/**
 * Channel categories (drizzle/0039): the workspace's own headings over its channels, as on
 * Discord. They belong to the workspace, so admins arrange them; which category a channel sits
 * under is the channel's managers' call (`updateRoom`). Deleting one leaves its channels
 * uncategorised, never deletes them.
 */

export const canManageCategories = (ctx: Pick<ChatCtx, "role">): boolean =>
  roleAtLeast(ctx.role, "admin");

function requireManager(ctx: ChatCtx): void {
  if (!canManageCategories(ctx)) throw forbidden("Only workspace admins can arrange categories");
}

/** Category names keep the case they were typed in (the sidebar shows them in small caps). */
export function cleanCategoryName(name: string): string {
  const value = name.replace(/\s+/g, " ").trim();
  if (!value) throw badRequest("Give the category a name");
  if (value.length > CHAT_CATEGORY_NAME_MAX) throw badRequest("That name is too long");
  return value;
}

export async function listCategories(workspaceId: string): Promise<ChatCategory[]> {
  return all<ChatCategory>(
    "SELECT id, name, position FROM chat_categories WHERE workspace_id = ? ORDER BY position, created_at",
    [workspaceId],
  );
}

/** Everyone with chat open refetches their room list, since categories reshape it for all. */
async function announce(workspaceId: string): Promise<void> {
  await publishRoomsChanged(workspaceId, [...(await liveMembers(workspaceId))]);
}

export async function createCategory(ctx: ChatCtx, name: string): Promise<ChatCategory> {
  requireManager(ctx);
  const clean = cleanCategoryName(name);
  const count = await first<{ n: number; top: number | null }>(
    "SELECT COUNT(*) AS n, MAX(position) AS top FROM chat_categories WHERE workspace_id = ?",
    [ctx.workspaceId],
  );
  if ((count?.n ?? 0) >= CHAT_CATEGORIES_MAX)
    throw badRequest(`A workspace can have up to ${CHAT_CATEGORIES_MAX} categories`);
  const category = { id: newId(), name: clean, position: (count?.top ?? -1) + 1 };
  const now = nowIso();
  await raw()
    .prepare(
      "INSERT INTO chat_categories (id, workspace_id, name, position, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(category.id, ctx.workspaceId, clean, category.position, ctx.user.id, now, now)
    .run();
  later(announce(ctx.workspaceId));
  return category;
}

export async function renameCategory(
  ctx: ChatCtx,
  id: string,
  name: string,
): Promise<ChatCategory> {
  requireManager(ctx);
  const clean = cleanCategoryName(name);
  const res = await raw()
    .prepare(
      "UPDATE chat_categories SET name = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
    )
    .bind(clean, nowIso(), id, ctx.workspaceId)
    .run();
  if (!res.meta.changes) throw notFound("That category isn’t here");
  later(announce(ctx.workspaceId));
  const row = await first<ChatCategory>(
    "SELECT id, name, position FROM chat_categories WHERE id = ?",
    [id],
  );
  return row!;
}

export async function deleteCategory(ctx: ChatCtx, id: string): Promise<void> {
  requireManager(ctx);
  const db = raw();
  const [gone] = await db.batch([
    db
      .prepare("DELETE FROM chat_categories WHERE id = ? AND workspace_id = ?")
      .bind(id, ctx.workspaceId),
    db
      .prepare(
        "UPDATE chat_rooms SET category_id = NULL WHERE workspace_id = ? AND category_id = ?",
      )
      .bind(ctx.workspaceId, id),
  ]);
  if (!gone?.meta.changes) throw notFound("That category isn’t here");
  later(announce(ctx.workspaceId));
}

/**
 * Puts the categories in the order given. Ids that aren't this workspace's are ignored, and
 * any left out keep their place after the ones named.
 */
export async function reorderCategories(ctx: ChatCtx, order: string[]): Promise<ChatCategory[]> {
  requireManager(ctx);
  const current = await listCategories(ctx.workspaceId);
  const byId = new Map(current.map((c) => [c.id, c]));
  const named = [...new Set(order)].filter((id) => byId.has(id));
  const next = [...named, ...current.map((c) => c.id).filter((id) => !named.includes(id))];
  const db = raw();
  const now = nowIso();
  const changes = next
    .map((id, position) => ({ id, position }))
    .filter(({ id, position }) => byId.get(id)!.position !== position);
  if (changes.length) {
    await db.batch(
      changes.map(({ id, position }) =>
        db
          .prepare(
            "UPDATE chat_categories SET position = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
          )
          .bind(position, now, id, ctx.workspaceId),
      ),
    );
    later(announce(ctx.workspaceId));
  }
  return next.map((id, position) => ({ ...byId.get(id)!, position }));
}

/** A category id a channel may be put under: this workspace's, or null. */
export async function checkCategory(ctx: ChatCtx, id: string | null): Promise<string | null> {
  if (!id) return null;
  const row = await first<{ id: string }>(
    "SELECT id FROM chat_categories WHERE id = ? AND workspace_id = ?",
    [id, ctx.workspaceId],
  );
  if (!row) throw notFound("That category isn’t here");
  return row.id;
}
