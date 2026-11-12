import { notFound, rateLimited } from "@/lib/errors";
import { route } from "@/server/api/handler";
import { localGet, localSet } from "@/server/cache/local";
import {
  getGrafanaConnection,
  promPassthroughPath,
  promResource,
  resolveDatasource,
} from "@/server/integrations/grafana";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/**
 * Read-only Prometheus metadata (label names and values, series, metric metadata) through the
 * workspace's Grafana, for the query builder and the code editor's autocomplete. The paths are
 * allow-listed; queries go through /api/grafana/query instead.
 */
export const GET = route(async (request, { params }) => {
  const { uid, path } = (await params) as { uid: string; path: string[] };
  const ctx = await requireWorkspaceContext({ minRole: "member" });
  if (!(await rateLimit(`grafana-meta:${ctx.user.id}`, 600, 60)).ok) throw rateLimited();
  const conn = await getGrafanaConnection(ctx.workspace.id);
  if (!conn) throw notFound("Grafana isn’t connected to this workspace");
  // "-" stands for "no preference": the workspace's default data source.
  const datasource = await resolveDatasource(ctx.workspace.id, conn, uid === "-" ? undefined : uid);
  const target = promPassthroughPath(path.join("/"), new URL(request.url).searchParams);
  // Metric names and labels change slowly, and the builder asks for the same lists often.
  const key = `grafana:meta:${ctx.workspace.id}:${conn.updatedAt}:${datasource.uid}:${target}`;
  let result = localGet<{ status: number; text: string }>(key);
  if (!result) {
    result = await promResource(conn, datasource.uid, target);
    if (result.status === 200) localSet(key, result, 30_000);
  }
  return new Response(result.text, {
    status: result.status >= 200 && result.status < 500 ? result.status : 502,
    headers: { "content-type": "application/json", "cache-control": "private, max-age=30" },
  });
});
