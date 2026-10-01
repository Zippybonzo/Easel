import { notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { propertyMap } from "@/server/db/queries/database";
import { requireLinkedValues, updateRowValues } from "@/server/db/queries/row-writes";
import { pages } from "@/server/db/schema";
import { requirePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";
import { z } from "zod";

export const PATCH = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  const [, page] = await Promise.all([
    requirePermission(user, pageId, "edit"),
    db().query.pages.findFirst({ where: eq(pages.id, pageId) }),
  ]);
  const { values } = await parseBody(request, z.object({ values: z.record(z.any()) }));
  if (!page?.databaseId) throw notFound("This page is not a database row");
  const props = await propertyMap(page.databaseId);
  await requireLinkedValues(user, page.databaseId, values, [pageId], props);
  return json({ row: await updateRowValues(pageId, values, user.id, { page, props }) });
});
