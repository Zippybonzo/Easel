import { notFound } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { loadRow } from "@/server/db/queries/rows";
import { pages } from "@/server/db/schema";
import { requirePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";

export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  const page = await db().query.pages.findFirst({ where: eq(pages.id, pageId) });
  if (!page?.databaseId) throw notFound("This page is not a database row");
  return json({ row: await loadRow(pageId, page.databaseId), databaseId: page.databaseId });
});
