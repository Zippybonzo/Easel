import { notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { upsertSelectOption } from "@/server/db/queries/properties";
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
  const body = await parseBody(
    request,
    z.object({
      name: z.string().min(1).max(120),
      color: z.string().optional(),
      sortIndex: z.number().optional(),
      group: z.string().max(60).nullable().optional(),
    }),
  );
  const id = await upsertSelectOption({ propertyId, ...body });
  return json({ id }, { status: 201 });
});
