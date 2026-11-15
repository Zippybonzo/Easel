import { summaryForAgent } from "@/server/ai/agents/page-summary";
import { getAgentFor } from "@/server/ai/agents/store";
import { requireAi } from "@/server/ai/config";
import { type RouteContext, json, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

type Params = RouteContext<{ agentId: string }>;

/**
 * The agent's own page, where its personality and memory live: its id (made now if this is the
 * first time it is asked for), what the caller may do with it, and a short preview. The agent
 * has to be one the caller can see, so a private agent's page is a 404 to everyone else.
 */
export const GET = route(async (_request, { params }: Params) => {
  const { agentId } = await params;
  const ctx = await requireWorkspaceContext();
  await requireAi(ctx, "customAgents");
  const agent = await getAgentFor(ctx, agentId);
  return json({ page: await summaryForAgent(ctx.user, ctx.workspace.id, agent.id) });
});
