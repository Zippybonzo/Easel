import { notFound, rateLimited } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import { getGrafanaConnection, resolveDatasource, runQueries } from "@/server/integrations/grafana";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

const DAY = 86_400_000;

/** Runs a block's PromQL through the workspace's Grafana and returns plain series. */
export const POST = route(
  async (request) => {
    const ctx = await requireWorkspaceContext({ minRole: "member" });
    if (!(await rateLimit(`grafana-query:${ctx.user.id}`, 240, 60)).ok)
      throw rateLimited("Too many chart refreshes. Try again in a minute.");
    const body = await parseBody(
      request,
      z.object({
        datasourceUid: z.string().max(100).default(""),
        queries: z
          .array(
            z.object({
              refId: z.string().min(1).max(8),
              expr: z.string().trim().min(1).max(8000),
              legend: z.string().max(200).default(""),
            }),
          )
          .min(1)
          .max(6),
        from: z.number().int(),
        to: z.number().int(),
        maxDataPoints: z.number().int().min(10).max(2000).default(600),
      }),
    );
    const to = Math.min(body.to, Date.now() + 60_000);
    const from = Math.max(body.from, to - 400 * DAY);
    const conn = await getGrafanaConnection(ctx.workspace.id);
    if (!conn) throw notFound("Grafana isn’t connected to this workspace");
    const datasource = await resolveDatasource(ctx.workspace.id, conn, body.datasourceUid);
    const result = await runQueries(
      conn,
      datasource,
      body.queries.map((q) => ({ ...q, legend: q.legend ?? "" })),
      {
        from: Math.min(from, to - 1000),
        to,
        maxDataPoints: body.maxDataPoints ?? 600,
      },
    );
    return json({ ...result, datasource });
  },
  // Read-only, so platform admins inspecting the workspace may run it too.
  { allowDuringInspect: true },
);
