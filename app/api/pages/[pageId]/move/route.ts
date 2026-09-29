import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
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

export const POST = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "full");
  const target = await parseBody(request, body);
  const source = await requirePage(pageId);
  await requireParentPermission(
    user,
    target.parentType,
    target.parentId,
    "edit",
    source.workspaceId,
  );
  const page = await movePage(pageId, target, user.id);
  await invalidateSidebar();
  return json({ page });
});
