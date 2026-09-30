import { notFound } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { getVersion, restoreVersion } from "@/server/db/queries/versions";
import { forceSnapshot, replaceDocument } from "@/server/durable-objects/client";
import { syncPageFileRefs } from "@/server/files";
import { requirePermission } from "@/server/permissions";

export const POST = route(async (_request, { params }) => {
  const { pageId, versionId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "edit");
  const version = await getVersion(versionId);
  if (version.pageId !== pageId) throw notFound("Version not found");
  await forceSnapshot(pageId);
  const result = await restoreVersion(versionId, user.id);
  await replaceDocument(result.pageId, result.snapshot, user.id);
  await syncPageFileRefs(
    result.pageId,
    { blocks: result.snapshot, icon: version.iconJson, cover: version.coverJson },
    user,
  );
  return json({ ok: true });
});
