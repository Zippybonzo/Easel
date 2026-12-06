import { notFound } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { pagePreview } from "@/server/db/queries/preview";
import { requirePermission } from "@/server/permissions";

export const GET = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  const timezone = new URL(request.url).searchParams.get("tz");
  const preview = await pagePreview(user, pageId, { timezone });
  if (!preview) throw notFound();
  return json(preview);
});
