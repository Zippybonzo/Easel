import { zFilterGroup } from "@/lib/zod";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { bulkUpdateRows, requireLinkedValues } from "@/server/db/queries/row-writes";
import {
  lockedRowIds,
  queryRows,
  requireRowsEditable,
  requireRowsOf,
} from "@/server/db/queries/rows";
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
  await requireRowsEditable(user, ids);
  if (!ids.length && body.filter) {
    const result = await queryRows({
      databaseId,
      filter: body.filter,
      limit: 1000,
      includeAggregations: false,
      userId: user.id,
    });
    // Protected rows a filter happens to match are left as they are.
    const locked = await lockedRowIds(
      user,
      result.rows.filter((r) => r.restricted).map((r) => r.id),
    );
    ids = result.rows.map((r) => r.id).filter((id) => !locked.has(id));
  }
  await requireLinkedValues(user, databaseId, body.values, ids);
  const updated = await bulkUpdateRows(ids, body.values, user.id);
  return json({ updated });
});
