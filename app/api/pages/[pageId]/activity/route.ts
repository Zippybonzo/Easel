import { json, requireAuthContext, route } from "@/server/api/handler";
import { pageActivity, propertyHistoryFor } from "@/server/db/queries/activity";
import { requirePermission } from "@/server/permissions";

export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  const [activity, propertyHistory] = await Promise.all([
    pageActivity(pageId, 50),
    propertyHistoryFor(pageId, 50),
  ]);
  return json({ activity, propertyHistory });
});
