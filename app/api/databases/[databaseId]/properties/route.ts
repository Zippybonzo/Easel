import { propertyTypeIds } from "@/database/properties/registry.types";
import { notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { loadProperties } from "@/server/db/queries/database";
import { createProperty } from "@/server/db/queries/properties";
import { requireRelationConfig } from "@/server/db/queries/row-writes";
import { requirePermission, resolvePagePermission } from "@/server/permissions";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { databaseId } = await params;
  const auth = await getAuth();
  const level = await resolvePagePermission(auth?.user ?? null, databaseId);
  if (level === "none") throw notFound();
  return json({ properties: await loadProperties(databaseId) });
});

export const POST = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "edit");
  const body = await parseBody(
    request,
    z.object({
      name: z.string().max(120).default("Property"),
      type: z.enum(propertyTypeIds as unknown as [string, ...string[]]),
      config: z.record(z.any()).optional(),
      options: z.array(z.object({ name: z.string(), color: z.string().optional() })).optional(),
    }),
  );
  if (body.type === "relation") await requireRelationConfig(user, body.config, databaseId);
  const property = await createProperty({ databaseId, actorId: user.id, ...(body as any) });
  return json({ property }, { status: 201 });
});
