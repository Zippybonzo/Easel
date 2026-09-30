import { requireAuthContext, route } from "@/server/api/handler";
import { formResponsesCsv, loadForm } from "@/server/db/queries/forms";
import { requirePermission } from "@/server/permissions";

export const GET = route(async (_request, { params }) => {
  const { viewId } = await params;
  const { user } = await requireAuthContext();
  const form = await loadForm(viewId);
  await requirePermission(user, form.databaseId, "edit");
  return new Response(await formResponsesCsv(viewId, user), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="form-responses.csv"`,
      "x-content-type-options": "nosniff",
    },
  });
});
