import { AppError } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { first } from "@/server/db/client";
import { movePage, requirePage } from "@/server/db/queries/pages";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { requirePermission } from "@/server/permissions/resolve";
import { requireParentPermission } from "@/server/permissions/targets";
import { z } from "zod";

const body = z.object({
  parentType: z.enum(["teamspace", "page", "database", "workspace_private"]),
  parentId: z.string().nullable(),
  index: z.number().int().min(0).optional(),
});

/** What the destination is called, for "Moved to …". */
async function parentTitle(parentType: string, parentId: string | null): Promise<string> {
  if (parentType === "workspace_private" || !parentId) return "Private";
  if (parentType === "teamspace") {
    const row = await first<{ name: string }>("SELECT name FROM teamspaces WHERE id = ?", [
      parentId,
    ]);
    return row?.name || "Teamspace";
  }
  const row = await first<{ title: string | null }>("SELECT title FROM pages WHERE id = ?", [
    parentId,
  ]);
  return row?.title || "Untitled";
}

export const POST = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "full");
  const target = await parseBody(request, body);
  const source = await requirePage(pageId);
  try {
    await requireParentPermission(
      user,
      target.parentType,
      target.parentId,
      "edit",
      source.workspaceId,
    );
  } catch (error) {
    // Marks a refusal that is about the destination, so a client can forget a remembered one.
    if (error instanceof AppError)
      throw new AppError(error.code, error.message, { destination: true });
    throw error;
  }
  // Where it was, in the terms the move takes (the index among its old siblings, the same list
  // movePage counts), so Undo puts it back exactly.
  const before = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM pages WHERE workspace_id = ? AND parent_type = ? AND parent_id IS ? AND id <> ? AND sort_index < ?",
    [source.workspaceId, source.parentType, source.parentId, pageId, source.sortIndex],
  );
  const from = {
    parentType: source.parentType,
    parentId: source.parentId,
    index: before?.n ?? 0,
  };
  const page = await movePage(pageId, target, user.id);
  await invalidateSidebar();
  return json({
    page,
    from,
    to: {
      parentType: target.parentType,
      parentId: target.parentId,
      title: await parentTitle(target.parentType, target.parentId),
    },
  });
});
