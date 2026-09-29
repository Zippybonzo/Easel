import { badRequest, notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import type { SessionUser } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { inSameWorkspace } from "@/server/db/queries/lookup";
import {
  bulkUpdateRows,
  createRow,
  requireLinkedValues,
  updateRowValues,
} from "@/server/db/queries/row-writes";
import { queryRows } from "@/server/db/queries/rows";
import { pages, properties } from "@/server/db/schema";
import { requirePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";
import { z } from "zod";

async function requireDatabase(user: SessionUser, id: unknown, sourceDatabaseId: string) {
  if (typeof id !== "string" || !id) throw badRequest("This button has no target database");
  await requirePermission(user, id, "edit");
  const target = await db().query.pages.findFirst({ where: eq(pages.id, id) });
  if (target?.kind !== "database") throw notFound("Database not found");
  if (!(await inSameWorkspace(sourceDatabaseId, id)))
    throw badRequest("A button can only change databases in its own workspace");
}

export const POST = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "edit");
  const { propertyId } = await parseBody(request, z.object({ propertyId: z.string() }));
  const row = await db().query.pages.findFirst({ where: eq(pages.id, pageId) });
  const property = await db().query.properties.findFirst({ where: eq(properties.id, propertyId) });
  if (!property || property.type !== "button" || !row?.databaseId)
    throw notFound("Button not found");
  if (property.databaseId !== row.databaseId) throw notFound("Button not found");

  const actions = (property.configJson as any)?.actions ?? [];
  for (const action of actions) {
    const self = action.type === "edit_property" && action.target === "self";
    if (action.type === "add_page" || (action.type === "edit_property" && !self))
      await requireDatabase(user, action.databaseId, row.databaseId);
    if (action.type === "add_page" || action.type === "edit_property")
      await requireLinkedValues(
        user,
        self ? row.databaseId : action.databaseId,
        action.values ?? {},
        self ? [pageId] : [],
      );
  }

  const results: unknown[] = [];

  for (const action of actions) {
    if (action.type === "add_page") {
      const created = await createRow({
        databaseId: action.databaseId,
        values: action.values ?? {},
        actorId: user.id,
      });
      results.push({ created: created.id });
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
