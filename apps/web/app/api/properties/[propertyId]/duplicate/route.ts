import { notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { duplicateProperty } from "@/server/db/queries/properties";
import { requireRelationConfig } from "@/server/db/queries/row-writes";
import { properties } from "@/server/db/schema";
import { requirePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { propertyId } = await params;
  const { user } = await requireAuthContext();
  const existing = await db().query.properties.findFirst({ where: eq(properties.id, propertyId) });
  if (!existing) throw notFound("Property not found");
  await requirePermission(user, existing.databaseId, "edit");
  const body = await parseBody(request, z.object({ withValues: z.boolean().optional() }));
  if (existing.type === "relation")
    await requireRelationConfig(
      user,
      { ...(existing.configJson ?? {}), twoWay: false, syncedPropertyId: null },
      existing.databaseId,
    );
  const property = await duplicateProperty(propertyId, user.id, body);
  return json({ property }, { status: 201 });
});
