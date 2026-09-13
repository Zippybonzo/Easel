import { json, requireAuthContext, route } from "@/server/api/handler";
import { getVersion } from "@/server/db/queries/versions";
import { requirePermission } from "@/server/permissions";

export const GET = route(async (_request, { params }) => {
  const { pageId, versionId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  return json({ version: await getVersion(versionId) });
});
