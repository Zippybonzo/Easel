import { agentInputSchema, createAgent, listAgents, toAgentDTO } from "@/server/ai/agents/store";
import { requireAi } from "@/server/ai/config";
import { json, parseBody, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/** The workspace's custom agents that this person can see (their private ones and shared ones). */
export const GET = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "customAgents");
  const params = new URL(request.url).searchParams;
  const archived = params.get("archived") === "1";
  // `?slim=1` is the sidebar's list: one indexed read, no run history and no creators.
  if (params.get("slim") === "1") {
    const agents = await listAgents(ctx, { ai, archived });
    return json({
      // Personal watchers have their own place (Watching in the hub), not the sidebar's.
      agents: agents
        .filter((a) => a.config.origin !== "watch")
        .map((a) => ({
          id: a.id,
          name: a.name,
          icon: a.icon,
          enabled: a.enabled,
          visibility: a.visibility,
          canEdit: a.canEdit,
        })),
    });
  }
  return json({ agents: await listAgents(ctx, { ai, archived, withLastRun: true }) });
});

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "customAgents");
  const input = agentInputSchema.parse(await parseBody(request, agentInputSchema));
  const row = await createAgent(ctx, input, { ai });
  return json({ agent: toAgentDTO(row, ctx, { canBuild: ai.canBuild }) }, { status: 201 });
});
