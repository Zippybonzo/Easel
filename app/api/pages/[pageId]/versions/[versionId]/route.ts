import { json, requireAuthContext, route } from "@/server/api/handler";
import { currentDetail, versionDetail } from "@/server/db/queries/versions";
import { requirePermission } from "@/server/permissions";

export const GET = route(async (_request, { params }) => {
  const { pageId, versionId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  const version =
    versionId === "current" ? await currentDetail(pageId) : await versionDetail(pageId, versionId);
  return json({ version });
});
