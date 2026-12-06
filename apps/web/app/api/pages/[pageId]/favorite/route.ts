import { json, requireAuthContext, route } from "@/server/api/handler";
import { toggleFavorite } from "@/server/db/queries/pages";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { requirePermission } from "@/server/permissions/resolve";

export const POST = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  const favorite = await toggleFavorite(user.id, pageId);
  await invalidateSidebar();
  return json({ favorite });
});
