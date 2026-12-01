import { json, requireAuthContext, route } from "@/server/api/handler";
import { enableSubItems } from "@/server/db/queries/properties";
import { requirePermission } from "@/server/permissions";

/** Sets up the Parent item / Sub-item relation pair on a database, or finds it if it exists. */
export const POST = route(async (_request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "edit");
  return json(await enableSubItems(databaseId, user.id), { status: 201 });
});
