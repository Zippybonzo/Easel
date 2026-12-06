import { json, parseBody, route } from "@/server/api/handler";
import { markRead } from "@/server/db/queries/notifications";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const { ids } = await parseBody(
    request,
    z.object({ ids: z.array(z.string()).max(500).optional() }),
  );
  // No `ids` means everything; an empty list means nothing, never everything.
  const marked = await markRead(ctx.user.id, ctx.workspace.id, ids);
  return json({ ok: true, ...(ids ? {} : { marked: marked.slice(0, 500) }) });
});
