import { stopWatcher } from "@/server/ai/agents/watchers";
import { requireAi } from "@/server/ai/config";
import { type RouteContext, json, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

type Params = RouteContext<{ agentId: string }>;

/** Stops one of the person’s own watchers. Anyone else’s is “not found”, admins included. */
export const DELETE = route(async (_request, { params }: Params) => {
  const { agentId } = await params;
  const ctx = await requireWorkspaceContext();
  await requireAi(ctx, "customAgents");
  await stopWatcher(ctx, agentId);
  return json({ ok: true });
});
