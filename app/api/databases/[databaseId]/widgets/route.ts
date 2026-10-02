import { zWidgetBatch } from "@/database/views/dashboard/config";
import { AppError, notFound } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { computeWidget } from "@/server/db/queries/dashboard";
import { isSourceOf } from "@/server/db/queries/data-sources";
import { workspaceOfPage } from "@/server/db/queries/lookup";
import { resolvePagePermission, resolvePagePermissions } from "@/server/permissions";
import { getWorkspaceById } from "@/server/tenancy/workspaces";

const NO_ACCESS = "You do not have access to this data source";

export const POST = route(async (request, { params }) => {
  const { databaseId } = await params;
  const auth = await getAuth();
  const viewer = auth?.user ?? null;
  if ((await resolvePagePermission(viewer, databaseId)) === "none") throw notFound();
  const body = await parseBody(request, zWidgetBatch);

  const sourceIds = [...new Set(body.queries.map((q) => q.sourceId))];
  const [levels, linked, workspaceId] = await Promise.all([
    resolvePagePermissions(viewer, sourceIds),
    Promise.all(sourceIds.map((id) => isSourceOf(databaseId, id))),
    workspaceOfPage(databaseId),
  ]);
  const allowed = new Set(
    sourceIds.filter((id, i) => linked[i] && (levels.get(id) ?? "none") !== "none"),
  );
  const workspace = workspaceId ? await getWorkspaceById(workspaceId) : null;
  const context = {
    viewer,
    timezone: body.timezone,
    weekStart: workspace?.settingsJson.startWeekOn,
  };

  const results = await Promise.all(
    body.queries.map(async (query) => {
      if (!allowed.has(query.sourceId))
        return { ok: false as const, status: 404, error: NO_ACCESS };
      try {
        return { ok: true as const, data: await computeWidget(query, context) };
      } catch (e) {
        if (e instanceof AppError)
          return { ok: false as const, status: e.status, error: e.message };
        console.error("dashboard widget failed", e);
        return { ok: false as const, status: 500, error: "This widget could not be loaded" };
      }
    }),
  );
  return json({ results });
});
