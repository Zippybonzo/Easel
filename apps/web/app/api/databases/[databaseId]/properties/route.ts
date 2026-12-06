import { autofillOf } from "@/ai/autofill";
import { type PropertyTypeId, propertyTypeIds } from "@/database/properties/registry.types";
import { notFound } from "@/lib/errors";
import { invalidateAutofill } from "@/server/ai/autofill";
import { requireAi } from "@/server/ai/config";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { loadProperties } from "@/server/db/queries/database";
import { workspaceOfPage } from "@/server/db/queries/lookup";
import { createProperty, discardProperties } from "@/server/db/queries/properties";
import { requireRelationConfig } from "@/server/db/queries/row-writes";
import { requirePermission, resolvePagePermission } from "@/server/permissions";
import { requireWorkspaceContext } from "@/server/tenancy/context";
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

/**
 * A property made with autofill on (the new-property menu's AI section): the same rules as
 * turning it on later. It needs the feature, and only a well-formed setting is kept.
 */
async function checkAutofill(
  databaseId: string,
  list: { type: string; config?: Record<string, any> }[],
): Promise<boolean> {
  const wanted = list.filter((item) => item.config?.ai);
  if (!wanted.length) return false;
  const ctx = await requireWorkspaceContext({ workspaceId: await workspaceOfPage(databaseId) });
  await requireAi(ctx, "autofill");
  for (const item of wanted)
    item.config = {
      ...item.config,
      ai: autofillOf({ type: item.type as PropertyTypeId, config: { ai: item.config?.ai } }),
    };
  return true;
}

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
    const autofill = await checkAutofill(databaseId, list);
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
    if (autofill) invalidateAutofill();
    return json({ properties: created }, { status: 201 });
  }
  const body = await parseBody(request, propertyBody);
  if (body.type === "relation") await requireRelationConfig(user, body.config, databaseId);
  const autofill = await checkAutofill(databaseId, [body]);
  const property = await createProperty({ databaseId, actorId: user.id, ...(body as any) });
  if (autofill) invalidateAutofill();
  return json({ property }, { status: 201 });
});
