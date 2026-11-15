import { duplicateAgent, toAgentDTO } from "@/server/ai/agents/store";
import { requireAi } from "@/server/ai/config";
import { type RouteContext, json, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

export const POST = route(async (_request, { params }: RouteContext<{ agentId: string }>) => {
  const { agentId } = await params;
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "customAgents");
  const row = await duplicateAgent(ctx, agentId, ai);
  return json({ agent: toAgentDTO(row, ctx, { canBuild: ai.canBuild }) }, { status: 201 });
});
