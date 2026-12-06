import { badRequest, forbidden, notFound } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { getVersion, restoreVersion } from "@/server/db/queries/versions";
import { pages } from "@/server/db/schema";
import { forceSnapshot, replaceDocument } from "@/server/durable-objects/client";
import { syncPageFileRefs } from "@/server/files";
import { requirePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";

export const POST = route(async (_request, { params }) => {
  const { pageId, versionId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "edit");
  if (versionId === "current") throw badRequest("The current version is already live");
  const version = await getVersion(versionId);
  if (version.pageId !== pageId) throw notFound("Version not found");
  const page = await db().query.pages.findFirst({
    columns: { locked: true },
    where: eq(pages.id, pageId),
  });
  if (page?.locked) throw forbidden("Unlock this page to restore a version");
  await forceSnapshot(pageId);
  const result = await restoreVersion(versionId, user.id);
  await replaceDocument(result.pageId, result.snapshot, user.id);
  await syncPageFileRefs(
    result.pageId,
    { blocks: result.snapshot, icon: version.iconJson, cover: version.coverJson },
    user,
  );
  return json({ ok: true, previousVersionId: result.previousVersionId });
});
