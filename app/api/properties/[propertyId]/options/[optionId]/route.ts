import { notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { deleteSelectOption, upsertSelectOption } from "@/server/db/queries/properties";
import { properties, selectOptions } from "@/server/db/schema";
import { requirePermission } from "@/server/permissions";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

async function guard(propertyId: string, optionId: string, user: any) {
  const row = await db().query.properties.findFirst({ where: eq(properties.id, propertyId) });
  if (!row) throw notFound("Property not found");
  await requirePermission(user, row.databaseId, "edit");
  const option = await db().query.selectOptions.findFirst({
    where: and(eq(selectOptions.id, optionId), eq(selectOptions.propertyId, propertyId)),
  });
  if (!option) throw notFound("Option not found");
}

export const PATCH = route(async (request, { params }) => {
  const { propertyId, optionId } = await params;
  const { user } = await requireAuthContext();
  await guard(propertyId, optionId, user);
  const body = await parseBody(
    request,
    z.object({
      name: z.string().min(1).max(120).optional(),
      color: z.string().optional(),
      group: z.string().max(60).nullable().optional(),
      sortIndex: z.number().optional(),
    }),
  );
  await upsertSelectOption({ propertyId, id: optionId, ...body });
  return json({ ok: true });
});

export const DELETE = route(async (_request, { params }) => {
  const { propertyId, optionId } = await params;
  const { user } = await requireAuthContext();
  await guard(propertyId, optionId, user);
  await deleteSelectOption(optionId, propertyId);
  return json({ ok: true });
});
