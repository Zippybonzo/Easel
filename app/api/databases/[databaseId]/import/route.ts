import { badRequest } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { requirePage } from "@/server/db/queries/pages";
import { importCsv } from "@/server/import";
import { requirePermission } from "@/server/permissions";
import { requireParentPermission } from "@/server/permissions/targets";

export const POST = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "edit");
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("Expected a CSV file");
  const page = await requirePage(databaseId);
  if (page.parentType === "database") throw badRequest("Cannot import next to a database row");
  const { workspaceId } = await requireParentPermission(
    user,
    page.parentType,
    page.parentType === "workspace_private" ? null : page.parentId,
    "edit",
    page.workspaceId,
  );
  const created = await importCsv(
    await file.text(),
    { parentType: page.parentType as any, parentId: page.parentId, workspaceId },
    user.id,
    file.name,
  );
  return json({ imported: created });
});
