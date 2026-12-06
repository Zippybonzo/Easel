import { actionFilters, listAiActions } from "@/server/ai/admin";
import { json, parseQuery, route } from "@/server/api/handler";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { z } from "zod";

/** What AI changed or sent out, newest first. `filters=1` also returns the filter menus. */
export const GET = route(async (request) => {
  const ctx = await requireWorkspaceAdmin();
  const q = parseQuery(
    request,
    z.object({
      cursor: z.string().max(100).optional(),
      userId: z.string().max(64).optional(),
      agentId: z.string().max(64).optional(),
      kind: z.enum(["write", "external"]).optional(),
      filters: z.enum(["1"]).optional(),
    }),
  );
  const [page, filters] = await Promise.all([
    listAiActions({ workspaceId: ctx.workspace.id, viewer: ctx.user, ...q }),
    q.filters ? actionFilters(ctx.workspace.id) : null,
  ]);
  return json({ ...page, filters });
});
