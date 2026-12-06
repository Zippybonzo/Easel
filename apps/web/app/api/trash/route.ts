import { json, route } from "@/server/api/handler";
import { visibleTrash } from "@/server/db/queries/trash";
import { visibleTeamspaceIds } from "@/server/permissions";
import { requireWorkspaceContext } from "@/server/tenancy/context";

export const GET = route(async () => {
  const ctx = await requireWorkspaceContext();
  const pages = await visibleTrash(ctx.user, ctx.workspace.id, await visibleTeamspaceIds(ctx));
  return json({ pages });
});
