import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { updateRowValues } from "@/server/db/queries/row-writes";
import { requirePermission } from "@/server/permissions";
import { z } from "zod";

export const PATCH = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "edit");
  const { values } = await parseBody(request, z.object({ values: z.record(z.any()) }));
  return json({ row: await updateRowValues(pageId, values, user.id) });
});
