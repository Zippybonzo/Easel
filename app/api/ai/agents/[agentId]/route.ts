import {
  agentPatchSchema,
  archiveAgent,
  getAgentDTO,
  toAgentDTO,
  updateAgent,
} from "@/server/ai/agents/store";
import { requireAi } from "@/server/ai/config";
import { type RouteContext, json, parseBody, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

type Params = RouteContext<{ agentId: string }>;

export const GET = route(async (_request, { params }: Params) => {
  const { agentId } = await params;
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "customAgents");
  return json({ agent: await getAgentDTO(ctx, agentId, ai) });
});

export const PATCH = route(async (request, { params }: Params) => {
  const { agentId } = await params;
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "customAgents");
  const patch = await parseBody(request, agentPatchSchema);
  const row = await updateAgent(ctx, agentId, patch, { ai });
  return json({ agent: toAgentDTO(row, ctx, { canBuild: ai.canBuild }) });
});

/** Archives the agent (it stops running and leaves the gallery); nothing is deleted for good. */
export const DELETE = route(async (_request, { params }: Params) => {
  const { agentId } = await params;
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "customAgents");
  await archiveAgent(ctx, agentId, true, ai);
  return json({ ok: true });
});
