import { listAgents } from "@/server/ai/agents/store";
import { requireAi } from "@/server/ai/config";
import { json, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/** The custom agents the caller can run, for choosing an `agent` to pass to `/v1/responses`. */
export const GET = route(async () => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "customAgents");
  const agents = await listAgents(ctx, { ai });
  return json({
    agents: agents
      .filter((a) => a.enabled)
      .map((a) => ({ id: a.id, name: a.name, description: a.description, icon: a.icon })),
  });
});
