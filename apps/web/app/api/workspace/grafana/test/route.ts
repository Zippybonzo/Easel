import { badRequest } from "@/lib/errors";
import { rateLimited } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import {
  getGrafanaConnection,
  grafanaJson,
  listDatasources,
  normaliseGrafanaUrl,
} from "@/server/integrations/grafana";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { z } from "zod";

/**
 * Tries a Grafana address and token without saving them; either falls back to the saved one.
 * Answers with Grafana's version and the PromQL data sources the token can query.
 */
export const POST = route(async (request) => {
  const ctx = await requireWorkspaceAdmin();
  if (!(await rateLimit(`grafana-test:${ctx.workspace.id}`, 20, 60)).ok) throw rateLimited();
  const body = await parseBody(
    request,
    z.object({
      url: z.string().trim().max(500).optional(),
      token: z.string().trim().max(500).optional(),
    }),
  );
  const saved = await getGrafanaConnection(ctx.workspace.id);
  const rawUrl = body.url || saved?.url;
  const token = body.token || saved?.token;
  if (!rawUrl) throw badRequest("Add Grafana’s address");
  if (!token) throw badRequest("Add a service account token");
  const url = normaliseGrafanaUrl(rawUrl);
  const [health, datasources] = await Promise.all([
    grafanaJson<{ version?: string }>({ url, token }, "/api/health").catch(() => null),
    listDatasources({ url, token }),
  ]);
  return json({ ok: true, url, version: health?.version ?? null, datasources });
});
