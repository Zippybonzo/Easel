import { json, parseBody, route } from "@/server/api/handler";
import { markUnread } from "@/server/db/queries/notifications";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const { ids } = await parseBody(request, z.object({ ids: z.array(z.string()).min(1).max(500) }));
  await markUnread(ctx.user.id, ctx.workspace.id, ids);
  return json({ ok: true });
});
