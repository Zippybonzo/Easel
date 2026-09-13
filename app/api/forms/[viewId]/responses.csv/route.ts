import { requireAuthContext, route } from "@/server/api/handler";
import { loadForm } from "@/server/db/queries/forms";
import { exportDatabaseCsv } from "@/server/export";
import { requirePermission } from "@/server/permissions";

export const GET = route(async (_request, { params }) => {
  const { viewId } = await params;
  const { user } = await requireAuthContext();
  const form = await loadForm(viewId);
  await requirePermission(user, form.databaseId, "view");
  const file = await exportDatabaseCsv(form.databaseId);
  return new Response(file.content, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="form-responses.csv"`,
    },
  });
});
