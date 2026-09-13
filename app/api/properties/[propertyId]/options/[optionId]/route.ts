import { notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { deleteSelectOption, upsertSelectOption } from "@/server/db/queries/properties";
import { properties } from "@/server/db/schema";
import { requirePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";
import { z } from "zod";

async function guard(propertyId: string, userId: any) {
  const row = await db().query.properties.findFirst({ where: eq(properties.id, propertyId) });
  if (!row) throw notFound("Property not found");
  await requirePermission(userId, row.databaseId, "edit");
}

export const PATCH = route(async (request, { params }) => {
  const { propertyId, optionId } = await params;
  const { user } = await requireAuthContext();
  await guard(propertyId, user);
  const body = await parseBody(
    request,
    z.object({
      name: z.string().min(1).max(120).optional(),
      color: z.string().optional(),
      group: z.enum(["todo", "in_progress", "complete"]).nullable().optional(),
      sortIndex: z.number().optional(),
    }),
  );
  await upsertSelectOption({ propertyId, id: optionId, name: body.name ?? "", ...body });
  return json({ ok: true });
});

export const DELETE = route(async (_request, { params }) => {
  const { propertyId, optionId } = await params;
  const { user } = await requireAuthContext();
  await guard(propertyId, user);
  await deleteSelectOption(optionId);
  return json({ ok: true });
});
