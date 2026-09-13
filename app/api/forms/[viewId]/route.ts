import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { loadForm, updateForm } from "@/server/db/queries/forms";
import { requirePermission } from "@/server/permissions";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { viewId } = await params;
  const { user } = await requireAuthContext();
  const form = await loadForm(viewId);
  await requirePermission(user, form.databaseId, "view");
  return json(form);
});

export const PATCH = route(async (request, { params }) => {
  const { viewId } = await params;
  const { user } = await requireAuthContext();
  const existing = await loadForm(viewId);
  await requirePermission(user, existing.databaseId, "edit");
  const body = await parseBody(
    request,
    z.object({
      document: z.array(z.any()).optional(),
      settings: z.record(z.any()).optional(),
      regenerateToken: z.boolean().optional(),
    }),
  );
  return json(await updateForm(viewId, body as any));
});
