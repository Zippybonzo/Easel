import { requireAi } from "@/server/ai/config";
import { listThreads } from "@/server/ai/threads";
import { json, parseQuery, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

/** The caller's own conversations, newest first. Nobody else's, admins included. */
export const GET = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  await requireAi(ctx, "agent");
  const query = parseQuery(
    request,
    z.object({
      q: z.string().max(200).optional(),
      before: z.string().max(40).optional(),
      limit: z.coerce.number().int().min(1).max(100).optional(),
    }),
  );
  return json(
    await listThreads(ctx.workspace.id, ctx.user.id, {
      query: query.q,
      before: query.before ?? null,
      limit: query.limit,
    }),
  );
});
