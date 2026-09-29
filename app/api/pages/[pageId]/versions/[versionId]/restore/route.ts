import { notFound } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { getVersion, restoreVersion } from "@/server/db/queries/versions";
import { forceSnapshot, replaceDocument } from "@/server/durable-objects/client";
import { requirePermission } from "@/server/permissions";

export const POST = route(async (_request, { params }) => {
  const { pageId, versionId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "edit");
  if ((await getVersion(versionId)).pageId !== pageId) throw notFound("Version not found");
  await forceSnapshot(pageId);
  const result = await restoreVersion(versionId, user.id);
  await replaceDocument(result.pageId, result.snapshot, user.id);
  return json({ ok: true });
});
