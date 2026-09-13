import { json, requireAuthContext, route } from "@/server/api/handler";
import { archivePage } from "@/server/db/queries/pages";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { requirePermission } from "@/server/permissions/resolve";

export const POST = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "full");
  await archivePage(pageId, user.id, false);
  await invalidateSidebar();
  return json({ ok: true });
});
