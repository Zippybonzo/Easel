import { zId, zPageCover, zPageIcon } from "@/lib/zod";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { createPage } from "@/server/db/queries/pages";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { requirePermission } from "@/server/permissions/resolve";
import { z } from "zod";

const body = z.object({
  parentType: z.enum(["teamspace", "page", "database", "workspace_private"]),
  parentId: z.string().nullable(),
  kind: z.enum(["page", "database"]).default("page"),
  title: z.string().max(2000).default(""),
  icon: zPageIcon.optional(),
  cover: zPageCover.optional(),
});

export const POST = route(async (request) => {
  const { user } = await requireAuthContext();
  const input = await parseBody(request, body);
  if (input.parentId && ["page", "database"].includes(input.parentType))
    await requirePermission(user, input.parentId, "edit");
  const page = await createPage({ ...input, actorId: user.id });
  await invalidateSidebar();
  return json({ id: page.id, page }, { status: 201 });
});
