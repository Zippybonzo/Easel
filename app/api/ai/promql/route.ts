import { notFound, rateLimited } from "@/lib/errors";
import { requireAi } from "@/server/ai/config";
import { suggestPromQL } from "@/server/ai/promql-help";
import { json, parseBody, route } from "@/server/api/handler";
import { getGrafanaConnection, resolveDatasource } from "@/server/integrations/grafana";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

/**
 * Writes or changes a Grafana block's PromQL from a description. Returns a query that has
 * already run once against the workspace's Grafana. Members only, like the Grafana routes.
 */
export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext({ minRole: "member" });
  const ai = await requireAi(ctx, "writing");
  const body = await parseBody(
    request,
    z.object({
      datasourceUid: z.string().max(100).default(""),
      request: z.string().trim().min(2).max(1000),
      current: z.string().max(8000).nullable().optional(),
    }),
  );
  const limit = await rateLimit(`ai-promql:${ctx.user.id}`, 20, 60);
  if (!limit.ok) throw rateLimited("That’s a lot of queries at once. Try again in a minute.");
  const conn = await getGrafanaConnection(ctx.workspace.id);
  if (!conn) throw notFound("Grafana isn’t connected to this workspace");
  const datasource = await resolveDatasource(
    ctx.workspace.id,
    conn,
    body.datasourceUid || undefined,
  );
  return json(
    await suggestPromQL({
      ai,
      userId: ctx.user.id,
      workspaceId: ctx.workspace.id,
      conn,
      datasource,
      request: body.request,
      current: body.current,
    }),
  );
});
