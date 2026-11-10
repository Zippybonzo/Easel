import { MAX_LAYOUT_SECTIONS, type StoredRowLayout } from "@/database/row-layout";
import { badRequest } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { publishSchemaChanged } from "@/server/collab/database";
import { db } from "@/server/db/client";
import { loadProperties } from "@/server/db/queries/database";
import { requirePage } from "@/server/db/queries/pages";
import { databaseTemplates } from "@/server/db/queries/row-writes";
import { pages } from "@/server/db/schema";
import { requirePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";
import { z } from "zod";

const id = z.string().min(1).max(64);

const layoutSchema = z.object({
  sections: z
    .array(
      z.discriminatedUnion("type", [
        z.object({
          id,
          type: z.literal("properties"),
          title: z.string().max(80).optional(),
          propertyIds: z.array(id).max(200),
        }),
        z.object({ id: z.literal("content"), type: z.literal("content") }),
        z.object({ id: z.literal("discussion"), type: z.literal("discussion") }),
      ]),
    )
    .max(MAX_LAYOUT_SECTIONS),
  panel: z.array(id).max(200),
  structure: z.enum(["simple", "tabbed"]).default("simple"),
  options: z.object({ propertyIcons: z.boolean(), fullWidth: z.boolean().default(false) }),
  knownIds: z.array(id).max(500).optional(),
});

const bodySchema = z.object({
  defaultTemplateId: id.nullable().optional(),
  rowLayout: layoutSchema.nullable().optional(),
});

export const PATCH = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "edit");
  const body = await parseBody(request, bodySchema);
  const page = await requirePage(databaseId);
  const settings = { ...(page.pageSettingsJson ?? {}) };

  if (body.defaultTemplateId !== undefined) {
    if (body.defaultTemplateId) {
      const templates = await databaseTemplates(databaseId);
      if (!templates.some((t: { id: string }) => t.id === body.defaultTemplateId))
        throw badRequest("That template does not belong to this database");
    }
    settings.defaultTemplateId = body.defaultTemplateId;
  }
  if (body.rowLayout !== undefined) {
    if (body.rowLayout) {
      const known = new Set((await loadProperties(databaseId)).map((p) => p.id));
      const layout = body.rowLayout;
      for (const section of layout.sections)
        if (section.type === "properties")
          section.propertyIds = section.propertyIds.filter((p) => known.has(p));
      layout.panel = layout.panel.filter((p) => known.has(p));
    }
    settings.rowLayout = body.rowLayout as StoredRowLayout | null;
  }

  await db()
    .update(pages)
    .set({ pageSettingsJson: settings, updatedAt: nowIso() })
    .where(eq(pages.id, databaseId));
  publishSchemaChanged(user.id, databaseId);
  return json({
    defaultTemplateId: settings.defaultTemplateId ?? null,
    rowLayout: settings.rowLayout ?? null,
  });
});
