import { json, requireAuthContext, route } from "@/server/api/handler";
import { restoreVersion } from "@/server/db/queries/versions";
import { replaceDocument } from "@/server/durable-objects/client";
import { requirePermission } from "@/server/permissions";

export const POST = route(async (_request, { params }) => {
  const { pageId, versionId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "edit");
  const result = await restoreVersion(versionId, user.id);
  await replaceDocument(result.pageId, result.snapshot);
  return json({ ok: true });
});
