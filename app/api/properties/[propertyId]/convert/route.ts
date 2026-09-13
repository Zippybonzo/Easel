import { propertyTypeIds } from "@/database/properties/registry.types";
import { notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { convertProperty } from "@/server/db/queries/properties";
import { properties } from "@/server/db/schema";
import { requirePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { propertyId } = await params;
  const { user } = await requireAuthContext();
  const row = await db().query.properties.findFirst({ where: eq(properties.id, propertyId) });
  if (!row) throw notFound("Property not found");
  await requirePermission(user, row.databaseId, "edit");
  const { type } = await parseBody(
    request,
    z.object({ type: z.enum(propertyTypeIds as unknown as [string, ...string[]]) }),
  );
  return json(await convertProperty(propertyId, type as any, user.id));
});
