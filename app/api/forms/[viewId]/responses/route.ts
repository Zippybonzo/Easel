import { json, requireAuthContext, route } from "@/server/api/handler";
import { extractQuestions, formResponses, formSummary, loadForm } from "@/server/db/queries/forms";
import { requirePermission } from "@/server/permissions";

const PREVIEW_TYPES = new Set([
  "text",
  "email",
  "phone",
  "url",
  "select",
  "multi_select",
  "number",
]);

export const GET = route(async (_request, { params }) => {
  const { viewId } = await params;
  const { user } = await requireAuthContext();
  const form = await loadForm(viewId);
  await requirePermission(user, form.databaseId, "edit");
  const [responses, summary] = await Promise.all([
    formResponses(
      viewId,
      form.databaseId,
      // Answers that can stand for the response: words, not a ticked box, a person or a file.
      extractQuestions(form.document)
        .map((q) => form.properties.find((p) => p.id === q.propertyId))
        .filter((p) => !!p && PREVIEW_TYPES.has(p.type))
        .map((p) => p!.id),
    ),
    formSummary(viewId),
  ]);
  return json({ responses, summary });
});
