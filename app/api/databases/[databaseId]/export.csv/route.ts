import { notFound } from "@/lib/errors";
import { requireAuthContext, route } from "@/server/api/handler";
import { loadView } from "@/server/db/queries/database";
import { exportDatabaseCsv } from "@/server/export";
import { requirePermission } from "@/server/permissions";
import { requireExportAllowed } from "@/server/workspace-policy-guards";

/** The viewer's time zone when the runtime knows it, so date filters match their calendar. */
function knownZone(raw: string | null): string | undefined {
  if (!raw) return undefined;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: raw });
    return raw;
  } catch {
    return undefined;
  }
}

export const GET = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "view");
  await requireExportAllowed(user, databaseId);
  const search = new URL(request.url).searchParams;
  const viewId = search.get("viewId");
  if (viewId && (await loadView(viewId).catch(() => null))?.databaseId !== databaseId)
    throw notFound("View not found");
  const file = await exportDatabaseCsv(databaseId, viewId, user, {
    timezone: knownZone(search.get("tz")),
  });
  return new Response(file.content, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${file.name}"`,
      "x-content-type-options": "nosniff",
    },
  });
});
