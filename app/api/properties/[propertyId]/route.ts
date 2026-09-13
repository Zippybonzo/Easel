import { notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { deleteProperty, updateProperty } from "@/server/db/queries/properties";
import { properties } from "@/server/db/schema";
import { requirePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";
import { z } from "zod";

async function databaseOf(propertyId: string): Promise<string> {
  const row = await db().query.properties.findFirst({ where: eq(properties.id, propertyId) });
  if (!row) throw notFound("Property not found");
  return row.databaseId;
}

export const PATCH = route(async (request, { params }) => {
  const { propertyId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, await databaseOf(propertyId), "edit");
  const patch = await parseBody(
    request,
    z.object({
      name: z.string().max(120).optional(),
      config: z.record(z.any()).optional(),
      description: z.string().nullable().optional(),
      width: z.number().nullable().optional(),
      hiddenByDefault: z.boolean().optional(),
      sortIndex: z.number().optional(),
    }),
  );
  return json({ property: await updateProperty(propertyId, patch, user.id) });
});

export const DELETE = route(async (_request, { params }) => {
  const { propertyId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, await databaseOf(propertyId), "edit");
  await deleteProperty(propertyId, user.id);
  return json({ ok: true });
});
