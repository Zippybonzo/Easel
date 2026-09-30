import { badRequest, forbidden, notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { requirePage } from "@/server/db/queries/pages";
import { requirePermission } from "@/server/permissions/resolve";
import { activeRoleIn } from "@/server/permissions/targets";
import { isPageTemplate, setPageTemplate } from "@/server/templates/queries";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  return json({ isTemplate: await isPageTemplate(pageId) });
});

export const PUT = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  const { isTemplate } = await parseBody(request, z.object({ isTemplate: z.boolean() }));
  await requirePermission(user, pageId, "full");
  const page = await requirePage(pageId);
  if (page.archived) throw notFound();
  if (page.kind !== "page" || page.databaseId)
    throw badRequest("Only standalone pages can be workspace templates");
  const access = await activeRoleIn(user, page.workspaceId);
  if (!access || access.role === "guest") throw forbidden("Guests cannot create templates");
  await setPageTemplate(pageId, isTemplate);
  return json({ isTemplate });
});
