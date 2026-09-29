import { json, route } from "@/server/api/handler";
import { onlyVisible, recentPages } from "@/server/db/queries/pages";
import { requireWorkspaceContext } from "@/server/tenancy/context";

export const GET = route(async () => {
  const ctx = await requireWorkspaceContext();
  return json(await onlyVisible(ctx.user, await recentPages(ctx.user.id, 20, ctx.workspace.id)));
});
