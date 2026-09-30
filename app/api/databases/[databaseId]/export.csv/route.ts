import { notFound } from "@/lib/errors";
import { requireAuthContext, route } from "@/server/api/handler";
import { loadView } from "@/server/db/queries/database";
import { exportDatabaseCsv } from "@/server/export";
import { requirePermission } from "@/server/permissions";

export const GET = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "view");
  const viewId = new URL(request.url).searchParams.get("viewId");
  if (viewId && (await loadView(viewId).catch(() => null))?.databaseId !== databaseId)
    throw notFound("View not found");
  const file = await exportDatabaseCsv(databaseId, viewId, user);
  return new Response(file.content, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${file.name}"`,
      "x-content-type-options": "nosniff",
    },
  });
});
