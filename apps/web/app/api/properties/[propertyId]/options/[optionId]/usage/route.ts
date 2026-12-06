import { notFound } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { optionUsageCount } from "@/server/db/queries/properties";
import { properties } from "@/server/db/schema";
import { requirePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";

export const GET = route(async (_request, { params }) => {
  const { propertyId, optionId } = await params;
  const { user } = await requireAuthContext();
  const property = await db().query.properties.findFirst({ where: eq(properties.id, propertyId) });
  if (!property) throw notFound("Property not found");
  await requirePermission(user, property.databaseId, "view");
  return json({ count: await optionUsageCount(propertyId, optionId) });
});
