import { json, requireAuthContext, route } from "@/server/api/handler";
import { loadView, viewHostOf } from "@/server/db/queries/database";
import { duplicateView } from "@/server/db/queries/views";
import { requirePermission } from "@/server/permissions";

export const POST = route(async (_request, { params }) => {
  const { viewId } = await params;
  const { user } = await requireAuthContext();
  const existing = await loadView(viewId);
  await requirePermission(user, viewHostOf(existing), "edit");
  return json({ view: await duplicateView(viewId, user.id) }, { status: 201 });
});
