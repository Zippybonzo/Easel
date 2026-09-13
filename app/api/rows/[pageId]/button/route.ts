import { badRequest, notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { bulkUpdateRows, createRow, updateRowValues } from "@/server/db/queries/row-writes";
import { queryRows } from "@/server/db/queries/rows";
import { pages, properties } from "@/server/db/schema";
import { requirePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "edit");
  const { propertyId } = await parseBody(request, z.object({ propertyId: z.string() }));
  const property = await db().query.properties.findFirst({ where: eq(properties.id, propertyId) });
  if (!property || property.type !== "button") throw notFound("Button not found");

  const actions = (property.configJson as any)?.actions ?? [];
  const results: unknown[] = [];

  for (const action of actions) {
    if (action.type === "add_page") {
      const row = await createRow({
        databaseId: action.databaseId,
        values: action.values ?? {},
        actorId: user.id,
      });
      results.push({ created: row.id });
    } else if (action.type === "edit_property") {
      if (action.target === "self") {
        await updateRowValues(pageId, action.values ?? {}, user.id);
        results.push({ updated: pageId });
      } else {
        const matched = await queryRows({
          databaseId: action.databaseId,
          filter: action.filter ?? null,
          limit: 500,
          includeAggregations: false,
          userId: user.id,
        });
        const updated = await bulkUpdateRows(
          matched.rows.map((r) => r.id),
          action.values ?? {},
          user.id,
        );
        results.push({ updated });
      }
    } else if (action.type === "open_page") {
      results.push({ open: action.pageId });
    }
  }

  return json({ results });
});
