import { badRequest } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import {
  deleteGrafanaConnection,
  getGrafanaConnection,
  listDatasources,
  normaliseGrafanaUrl,
  saveGrafanaConnection,
  tokenHint,
} from "@/server/integrations/grafana";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { z } from "zod";

/** The workspace's Grafana connection, for the admin settings. The token never comes back. */
export const GET = route(async () => {
  const ctx = await requireWorkspaceAdmin();
  const conn = await getGrafanaConnection(ctx.workspace.id);
  return json({
    configured: !!conn,
    url: conn?.url ?? null,
    tokenHint: conn ? tokenHint(conn.token) : null,
    defaultDatasourceUid: conn?.defaultDatasourceUid ?? null,
    updatedAt: conn?.updatedAt ?? null,
  });
});

export const PUT = route(async (request) => {
  const ctx = await requireWorkspaceAdmin();
  const body = await parseBody(
    request,
    z.object({
      url: z.string().trim().min(1).max(500),
      /** Leave out to keep the saved token. */
      token: z.string().trim().min(8).max(500).optional(),
      defaultDatasourceUid: z.string().trim().max(100).nullable().optional(),
    }),
  );
  const existing = await getGrafanaConnection(ctx.workspace.id);
  const url = normaliseGrafanaUrl(body.url);
  const token = body.token ?? existing?.token;
  if (!token) throw badRequest("Add a service account token");
  // Only save a connection that works, so blocks never meet a half-set-up Grafana.
  const datasources = await listDatasources({ url, token });
  const defaultDatasourceUid =
    body.defaultDatasourceUid === undefined
      ? (existing?.defaultDatasourceUid ?? null)
      : body.defaultDatasourceUid || null;
  if (defaultDatasourceUid && !datasources.some((d) => d.uid === defaultDatasourceUid))
    throw badRequest("That default data source isn’t one this token can use");
  await saveGrafanaConnection(ctx.workspace.id, ctx.user.id, { url, token, defaultDatasourceUid });
  return json({
    configured: true,
    url,
    tokenHint: tokenHint(token),
    defaultDatasourceUid,
    datasources,
  });
});

export const DELETE = route(async () => {
  const ctx = await requireWorkspaceAdmin();
  await deleteGrafanaConnection(ctx.workspace.id);
  return json({ configured: false });
});
