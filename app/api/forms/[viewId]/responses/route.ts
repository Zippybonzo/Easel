import { json, requireAuthContext, route } from "@/server/api/handler";
import { formResponses, formSummary, loadForm } from "@/server/db/queries/forms";
import { requirePermission } from "@/server/permissions";

export const GET = route(async (_request, { params }) => {
  const { viewId } = await params;
  const { user } = await requireAuthContext();
  const form = await loadForm(viewId);
  await requirePermission(user, form.databaseId, "edit");
  const [responses, summary] = await Promise.all([
    formResponses(viewId, form.databaseId),
    formSummary(viewId),
  ]);
  return json({ responses, summary });
});
