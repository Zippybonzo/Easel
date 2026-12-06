import { json, route } from "@/server/api/handler";
import { getGrafanaConnection } from "@/server/integrations/grafana";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/** Whether Grafana blocks can run here, and where "Open in Grafana" links point. */
export const GET = route(async () => {
  const ctx = await requireWorkspaceContext({ minRole: "member" });
  const conn = await getGrafanaConnection(ctx.workspace.id);
  return json({
    configured: !!conn,
    url: conn?.url ?? null,
    defaultDatasourceUid: conn?.defaultDatasourceUid ?? null,
  });
});
