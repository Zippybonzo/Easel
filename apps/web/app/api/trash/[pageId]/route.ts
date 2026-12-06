import { badRequest } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { recordActivity } from "@/server/db/queries/activity";
import { deletePagePermanently, getPage } from "@/server/db/queries/pages";
import { requirePermission } from "@/server/permissions";
import { removeFromIndex } from "@/server/search";

export const DELETE = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "full");
  // Only what is in Trash can be deleted for good, never a page that is still in use.
  if (!(await getPage(pageId))?.archived) throw badRequest("Move the page to Trash first");
  await recordActivity({ actorId: user.id, pageId, kind: "page.deleted", payload: {} });
  await removeFromIndex(pageId);
  await deletePagePermanently(pageId);
  return json({ ok: true });
});
