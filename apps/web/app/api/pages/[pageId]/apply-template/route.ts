import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { applyBuiltInTemplate, applyWorkspaceTemplate } from "@/server/templates/apply";
import { z } from "zod";

const body = z.union([
  z.object({ templateId: z.string().min(1).max(64) }),
  z.object({ sourcePageId: z.string().min(1).max(64) }),
]);

export const POST = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  const input = await parseBody(request, body);
  const applied =
    "templateId" in input
      ? await applyBuiltInTemplate(user, pageId, input.templateId)
      : await applyWorkspaceTemplate(user, pageId, input.sourcePageId);
  await invalidateSidebar();
  return json(applied);
});
