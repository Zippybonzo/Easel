import { requireAuthContext, route } from "@/server/api/handler";
import { exportDatabaseCsv } from "@/server/export";
import { requirePermission } from "@/server/permissions";

export const GET = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "view");
  const viewId = new URL(request.url).searchParams.get("viewId");
  const file = await exportDatabaseCsv(databaseId, viewId);
  return new Response(file.content, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${file.name}"`,
      "x-content-type-options": "nosniff",
    },
  });
});
