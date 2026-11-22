import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { deleteRows } from "@/server/db/queries/row-writes";
import { requireRowsEditable, requireRowsOf } from "@/server/db/queries/rows";
import { requirePermission } from "@/server/permissions";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "edit");
  const { pageIds } = await parseBody(request, z.object({ pageIds: z.array(z.string()) }));
  await requireRowsOf(databaseId, pageIds);
  await requireRowsEditable(user, pageIds);
  await deleteRows(pageIds, user.id);
  return json({ deleted: pageIds.length });
});
