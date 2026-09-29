import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { reorderRows } from "@/server/db/queries/row-writes";
import { requireRowsOf } from "@/server/db/queries/rows";
import { requirePermission } from "@/server/permissions";
import { z } from "zod";

export const POST = route(async (request) => {
  const { user } = await requireAuthContext();
  const body = await parseBody(
    request,
    z.object({
      databaseId: z.string(),
      pageId: z.string(),
      beforeId: z.string().nullable().optional(),
      afterId: z.string().nullable().optional(),
      groupKey: z.string().nullable().optional(),
      viewId: z.string().nullable().optional(),
    }),
  );
  await requirePermission(user, body.databaseId, "edit");
  await requireRowsOf(body.databaseId, [body.pageId]);
  const sortIndex = await reorderRows(body);
  return json({ sortIndex });
});
