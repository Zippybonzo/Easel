import { json, requireAuthContext, route } from "@/server/api/handler";
import { recordActivity } from "@/server/db/queries/activity";
import { deletePagePermanently } from "@/server/db/queries/pages";
import { requirePermission } from "@/server/permissions";
import { removeFromIndex } from "@/server/search";

export const DELETE = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "full");
  await recordActivity({ actorId: user.id, pageId, kind: "page.deleted", payload: {} });
  await removeFromIndex(pageId);
  await deletePagePermanently(pageId);
  return json({ ok: true });
});
