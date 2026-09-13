import { json, requireAuthContext, route } from "@/server/api/handler";
import { createRow, databaseTemplates } from "@/server/db/queries/row-writes";
import { requirePermission } from "@/server/permissions";

export const GET = route(async (_request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "view");
  return json({ templates: await databaseTemplates(databaseId) });
});

export const POST = route(async (_request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "edit");
  const row = await createRow({
    databaseId,
    actorId: user.id,
    isTemplate: true,
    title: "Untitled template",
  });
  return json({ row }, { status: 201 });
});
