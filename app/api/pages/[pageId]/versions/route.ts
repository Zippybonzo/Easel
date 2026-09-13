import { json, requireAuthContext, route } from "@/server/api/handler";
import { createVersion, listVersions } from "@/server/db/queries/versions";
import { requirePermission } from "@/server/permissions";

export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  return json({ groups: await listVersions(pageId) });
});

export const POST = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "edit");
  const id = await createVersion({ pageId, actorId: user.id, reason: "manual" });
  return json({ id }, { status: 201 });
});
