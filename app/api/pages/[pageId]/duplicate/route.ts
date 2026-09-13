import { json, requireAuthContext, route } from "@/server/api/handler";
import { duplicatePage } from "@/server/db/queries/pages";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { requirePermission } from "@/server/permissions/resolve";

export const POST = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  const page = await duplicatePage(pageId, user.id);
  await invalidateSidebar();
  return json({ id: page.id, page }, { status: 201 });
});
