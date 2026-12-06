import { pageMentionState } from "@/server/ai/agents/page-mention";
import { type RouteContext, json, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/**
 * How a sent mention’s run is going: working, done or failed. Only for the person whose
 * conversation it is; anyone else gets a 404 and shows the chip as plain.
 */
export const GET = route(async (_request, { params }: RouteContext<{ threadId: string }>) => {
  const { threadId } = await params;
  const ctx = await requireWorkspaceContext();
  return json({ state: await pageMentionState(ctx, threadId) });
});
