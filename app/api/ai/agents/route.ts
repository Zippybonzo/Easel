import { agentInputSchema, createAgent, listAgents, toAgentDTO } from "@/server/ai/agents/store";
import { requireAi } from "@/server/ai/config";
import { json, parseBody, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/** The workspace's custom agents that this person can see (their private ones and shared ones). */
export const GET = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "customAgents");
  const archived = new URL(request.url).searchParams.get("archived") === "1";
  return json({ agents: await listAgents(ctx, { ai, archived, withLastRun: true }) });
});

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "customAgents");
  const input = agentInputSchema.parse(await parseBody(request, agentInputSchema));
  const row = await createAgent(ctx, input, { ai });
  return json({ agent: toAgentDTO(row, ctx, { canBuild: ai.canBuild }) }, { status: 201 });
});
