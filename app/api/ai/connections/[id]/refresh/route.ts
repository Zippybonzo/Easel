import { rateLimited } from "@/lib/errors";
import { requireAi } from "@/server/ai/config";
import { refreshConnection, toConnectionDTO } from "@/server/ai/connections/store";
import { type RouteContext, json, route } from "@/server/api/handler";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/** Connects again, lists the tools and saves the result ("Refresh tools" and "Test connection"). */
export const POST = route(async (request, { params }: RouteContext<{ id: string }>) => {
  const { id } = await params;
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "connectors");
  if (!(await rateLimit(`conn-test:${ctx.user.id}`, 20, 60)).ok)
    throw rateLimited("Slow down a moment");
  const { row, ok, message } = await refreshConnection(ctx, id, request.signal);
  return json({ connection: toConnectionDTO(row, ctx, ai), ok, message });
});
