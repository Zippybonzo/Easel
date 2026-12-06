import { resolveAi } from "@/server/ai/config";
import { unreadCount } from "@/server/ai/threads";
import { json, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/** How many agent messages wait for the caller: the dot on the launcher and the top bar. */
export const GET = route(async () => {
  const ctx = await requireWorkspaceContext();
  const ai = await resolveAi(ctx.workspace.id, ctx.role);
  if (ai.reason !== null && ai.reason !== "over_budget") return json({ count: 0, agents: {} });
  return json(await unreadCount(ctx.workspace.id, ctx.user.id));
});
