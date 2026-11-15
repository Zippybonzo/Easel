import { resumableThreadId } from "@/server/ai/agents/conversation";
import { getAgentFor } from "@/server/ai/agents/store";
import { requireAi } from "@/server/ai/config";
import { type RouteContext, json, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/**
 * The conversation to open for this agent: the person's one continuing thread when the agent
 * keeps one (`conversation: "continuous"`) and they have started it, otherwise null, which
 * means "start a new chat".
 */
export const GET = route(async (_request, { params }: RouteContext<{ agentId: string }>) => {
  const { agentId } = await params;
  const ctx = await requireWorkspaceContext();
  await requireAi(ctx, "customAgents");
  const row = await getAgentFor(ctx, agentId);
  return json({ threadId: await resumableThreadId(ctx.workspace.id, ctx.user.id, row.id) });
});
