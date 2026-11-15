import { badRequest } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { duplicatePage, isAgentPage, requirePage } from "@/server/db/queries/pages";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { requirePermission } from "@/server/permissions/resolve";
import { requireParentPermission } from "@/server/permissions/targets";

export const POST = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  const source = await requirePage(pageId);
  if (source.kind === "base") throw badRequest("Bases cannot be duplicated yet");
  if (isAgentPage(source))
    throw badRequest("An agent’s page can’t be duplicated. Each agent has just the one.");
  await requireParentPermission(
    user,
    source.parentType,
    source.parentType === "workspace_private" ? null : source.parentId,
    "edit",
    source.workspaceId,
  );
  const page = await duplicatePage(pageId, user.id);
  await invalidateSidebar();
  return json({ id: page.id, page }, { status: 201 });
});
