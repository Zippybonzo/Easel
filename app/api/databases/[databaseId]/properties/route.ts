import { propertyTypeIds } from "@/database/properties/registry.types";
import { notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { loadProperties } from "@/server/db/queries/database";
import { createProperty, discardProperties } from "@/server/db/queries/properties";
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

const propertyBody = z.object({
  name: z.string().max(120).default("Property"),
  type: z.enum(propertyTypeIds as unknown as [string, ...string[]]),
  config: z.record(z.any()).optional(),
  options: z.array(z.object({ name: z.string(), color: z.string().optional() })).optional(),
});

export const POST = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "edit");
  const raw = (await request
    .clone()
    .json()
    .catch(() => null)) as { properties?: unknown } | null;
  if (raw && Array.isArray(raw.properties)) {
    // Several at once (a pasted sheet's columns): created in order, all or none.
    const { properties: list } = await parseBody(
      request,
      z.object({ properties: z.array(propertyBody).min(1).max(30) }),
    );
    // Checked up front, so a refusal creates nothing at all.
    for (const item of list)
      if (item.type === "relation") await requireRelationConfig(user, item.config, databaseId);
    const created = [];
    try {
      for (const item of list) {
        created.push(await createProperty({ databaseId, actorId: user.id, ...(item as any) }));
      }
    } catch (error) {
      await discardProperties(created.map((p) => p.id)).catch((e) =>
        console.error("bulk property rollback failed", e),
      );
      throw error;
    }
    return json({ properties: created }, { status: 201 });
  }
  const body = await parseBody(request, propertyBody);
  if (body.type === "relation") await requireRelationConfig(user, body.config, databaseId);
  const property = await createProperty({ databaseId, actorId: user.id, ...(body as any) });
  return json({ property }, { status: 201 });
});
