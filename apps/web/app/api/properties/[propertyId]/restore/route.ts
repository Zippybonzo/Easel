import { notFound } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { restoreProperty } from "@/server/db/queries/properties";
import { properties } from "@/server/db/schema";
import { requirePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";

export const POST = route(async (_request, { params }) => {
  const { propertyId } = await params;
  const { user } = await requireAuthContext();
  const row = await db().query.properties.findFirst({ where: eq(properties.id, propertyId) });
  if (!row) throw notFound("Property not found");
  await requirePermission(user, row.databaseId, "edit");
  await restoreProperty(propertyId, user.id);
  return json({ ok: true });
});
