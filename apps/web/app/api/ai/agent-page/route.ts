import { summaryForAgent } from "@/server/ai/agents/page-summary";
import { requireAi } from "@/server/ai/config";
import { json, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/**
 * Easel Agent's page for this workspace (one per workspace, made the first time it is asked for):
 * readable by every member, editable by owners and admins.
 */
export const GET = route(async () => {
  const ctx = await requireWorkspaceContext();
  await requireAi(ctx, "agent");
  return json({ page: await summaryForAgent(ctx.user, ctx.workspace.id, null) });
});
