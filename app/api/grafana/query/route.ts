import { notFound, rateLimited } from "@/lib/errors";
import { STEP_PATTERN } from "@/lib/grafana/config";
import { json, parseBody, route } from "@/server/api/handler";
import { localGet, localSet } from "@/server/cache/local";
import { getGrafanaConnection, resolveDatasource, runQueries } from "@/server/integrations/grafana";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

const DAY = 86_400_000;
/** The widest range a chart may ask for: enough for "Last 2 years" and "Previous year". */
const MAX_SPAN = 800 * DAY;
const CACHE_MS = 10_000;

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
              instant: z.boolean().optional(),
              minStep: z.string().max(40).regex(STEP_PATTERN).or(z.literal("")).optional(),
            }),
          )
          .min(1)
          .max(6),
        from: z.number().int(),
        to: z.number().int(),
        maxDataPoints: z.number().int().min(10).max(2000).default(600),
      }),
    );
    const maxDataPoints = body.maxDataPoints ?? 600;
    const rawTo = Math.min(body.to, Date.now() + 60_000);
    const rawFrom = Math.min(Math.max(body.from, rawTo - MAX_SPAN), rawTo - 1000);
    // Snap both ends to the step, as Grafana does. Charts then line up between refreshes,
    // and everyone looking at the same chart in the same few seconds shares one answer.
    const step = Math.max(10_000, Math.ceil((rawTo - rawFrom) / maxDataPoints / 1000) * 1000);
    const to = Math.ceil(rawTo / step) * step;
    const from = Math.floor(rawFrom / step) * step;
    const conn = await getGrafanaConnection(ctx.workspace.id);
    if (!conn) throw notFound("Grafana isn’t connected to this workspace");
    const datasource = await resolveDatasource(ctx.workspace.id, conn, body.datasourceUid);
    const queries = body.queries.map((q) => ({ ...q, legend: q.legend ?? "" }));
    const key = `grafana:q:${ctx.workspace.id}:${conn.updatedAt}:${datasource.uid}:${from}:${to}:${maxDataPoints}:${JSON.stringify(queries)}`;
    let result = localGet<Awaited<ReturnType<typeof runQueries>>>(key);
    if (!result) {
      result = await runQueries(conn, datasource, queries, { from, to, maxDataPoints });
      if (!result.errors.length) localSet(key, result, CACHE_MS);
    }
    return json({ ...result, datasource, window: { from, to } });
  },
  // Read-only, so platform admins inspecting the workspace may run it too.
  { allowDuringInspect: true },
);
