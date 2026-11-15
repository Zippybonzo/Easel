import { setMuted } from "@/server/ai/agents/messaging";
import { getAgentFor } from "@/server/ai/agents/store";
import { requireAi } from "@/server/ai/config";
import { json, route, type RouteContext } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

type Params = RouteContext<{ agentId: string }>;

/** Mute an agent for yourself: it stops starting conversations with you and notifying you. */
export const POST = route(async (_request, { params }: Params) => {
  const { agentId } = await params;
  const ctx = await requireWorkspaceContext();
  await requireAi(ctx, "customAgents");
  const agent = await getAgentFor(ctx, agentId);
  await setMuted(ctx.user.id, agent.id, true);
  return json({ muted: true });
});

export const DELETE = route(async (_request, { params }: Params) => {
  const { agentId } = await params;
  const ctx = await requireWorkspaceContext();
  await requireAi(ctx, "customAgents");
  const agent = await getAgentFor(ctx, agentId);
  await setMuted(ctx.user.id, agent.id, false);
  return json({ muted: false });
});
