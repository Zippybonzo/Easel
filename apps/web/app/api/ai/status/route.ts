import { resolveAi, toClientState } from "@/server/ai/config";
import { json, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/** What AI can do for the caller in this workspace. The app shell already has this on load. */
export const GET = route(async () => {
  const ctx = await requireWorkspaceContext();
  return json(toClientState(await resolveAi(ctx.workspace.id, ctx.role)));
});
