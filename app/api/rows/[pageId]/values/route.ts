import { notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { requireRelationValues, updateRowValues } from "@/server/db/queries/row-writes";
import { pages } from "@/server/db/schema";
import { requirePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";
import { z } from "zod";

export const PATCH = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "edit");
  const { values } = await parseBody(request, z.object({ values: z.record(z.any()) }));
  const page = await db().query.pages.findFirst({ where: eq(pages.id, pageId) });
  if (!page?.databaseId) throw notFound("This page is not a database row");
  await requireRelationValues(user, page.databaseId, values, [pageId]);
  return json({ row: await updateRowValues(pageId, values, user.id) });
});
