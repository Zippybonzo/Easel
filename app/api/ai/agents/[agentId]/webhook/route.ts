import { revokeWebhook, rotateWebhook } from "@/server/ai/agents/store";
import { requireAi } from "@/server/ai/config";
import { type RouteContext, json, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

type Params = RouteContext<{ agentId: string }>;

/** Makes a new webhook address (replacing any old one). The token is in this response only. */
export const POST = route(async (_request, { params }: Params) => {
  const { agentId } = await params;
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "customAgents");
  return json(await rotateWebhook(ctx, agentId, ai), { headers: { "cache-control": "no-store" } });
});

export const DELETE = route(async (_request, { params }: Params) => {
  const { agentId } = await params;
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "customAgents");
  await revokeWebhook(ctx, agentId, ai);
  return json({ ok: true });
});
