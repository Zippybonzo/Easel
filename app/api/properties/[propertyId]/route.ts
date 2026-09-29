import { notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { deleteProperty, updateProperty } from "@/server/db/queries/properties";
import { requireRelationConfig } from "@/server/db/queries/row-writes";
import { properties } from "@/server/db/schema";
import { requirePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";
import { z } from "zod";

async function propertyOf(propertyId: string) {
  const row = await db().query.properties.findFirst({ where: eq(properties.id, propertyId) });
  if (!row) throw notFound("Property not found");
  return row;
}

export const PATCH = route(async (request, { params }) => {
  const { propertyId } = await params;
  const { user } = await requireAuthContext();
  const existing = await propertyOf(propertyId);
  await requirePermission(user, existing.databaseId, "edit");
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
  if (existing.type === "relation" && patch.config)
    await requireRelationConfig(
      user,
      { ...(existing.configJson ?? {}), ...patch.config },
      existing.databaseId,
    );
  return json({ property: await updateProperty(propertyId, patch, user.id) });
});

export const DELETE = route(async (_request, { params }) => {
  const { propertyId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, (await propertyOf(propertyId)).databaseId, "edit");
  await deleteProperty(propertyId, user.id);
  return json({ ok: true });
});
