import { zFilterGroup } from "@/lib/zod";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { bulkUpdateRows, requireRelationValues } from "@/server/db/queries/row-writes";
import { queryRows, requireRowsOf } from "@/server/db/queries/rows";
import { requirePermission } from "@/server/permissions";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "edit");
  const body = await parseBody(
    request,
    z.object({
      pageIds: z.array(z.string()).optional(),
      filter: zFilterGroup.nullable().optional(),
      values: z.record(z.any()),
    }),
  );
  let ids = body.pageIds ?? [];
  await requireRowsOf(databaseId, ids);
  if (!ids.length && body.filter) {
    const result = await queryRows({
      databaseId,
      filter: body.filter,
      limit: 1000,
      includeAggregations: false,
      userId: user.id,
    });
    ids = result.rows.map((r) => r.id);
  }
  await requireRelationValues(user, databaseId, body.values, ids);
  const updated = await bulkUpdateRows(ids, body.values, user.id);
  return json({ updated });
});
