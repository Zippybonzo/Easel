import { notFound } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { cachedDatasources, getGrafanaConnection } from "@/server/integrations/grafana";
import { requireWorkspaceContext } from "@/server/tenancy/context";

export const GET = route(async () => {
  const ctx = await requireWorkspaceContext({ minRole: "member" });
  const conn = await getGrafanaConnection(ctx.workspace.id);
  if (!conn) throw notFound("Grafana isn’t connected to this workspace");
  return json({
    datasources: await cachedDatasources(ctx.workspace.id, conn),
    defaultDatasourceUid: conn.defaultDatasourceUid,
  });
});
