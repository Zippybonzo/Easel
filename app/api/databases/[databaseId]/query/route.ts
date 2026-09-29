import { notFound } from "@/lib/errors";
import { zQueryBody } from "@/lib/zod";
import { json, parseBody, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { loadView } from "@/server/db/queries/database";
import { queryRows } from "@/server/db/queries/rows";
import { resolvePagePermission } from "@/server/permissions";

export const POST = route(async (request, { params }) => {
  const { databaseId } = await params;
  const auth = await getAuth();
  const level = await resolvePagePermission(auth?.user ?? null, databaseId);
  if (level === "none") throw notFound();
  const body = await parseBody(request, zQueryBody);
  const loaded = body.viewId ? await loadView(body.viewId).catch(() => null) : null;
  const view = loaded?.databaseId === databaseId ? loaded : null;

  const result = await queryRows({
    databaseId,
    filter: body.filter ?? view?.filter ?? null,
    sorts: (body.sorts ?? view?.sorts ?? []) as any,
    groupBy: (body.groupBy ?? view?.group ?? null) as any,
    subGroupBy: (body.subGroupBy ?? view?.subGroup ?? null) as any,
    search: body.search,
    limit: body.limit,
    cursor: body.cursor,
    userId: auth?.user.id ?? null,
    viewer: auth?.user ?? null,
    includeAggregations: body.includeAggregations,
    aggregations: view?.options.aggregations,
    includeTemplates: body.includeTemplates,
  });
  return json(result);
});
