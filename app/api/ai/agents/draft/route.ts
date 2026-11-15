import { rateLimited } from "@/lib/errors";
import { draftAgent } from "@/server/ai/agents/draft";
import { requireAi, requireBuilder } from "@/server/ai/config";
import { json, parseBody, route } from "@/server/api/handler";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

const body = z.object({
  description: z.string().trim().min(3, "Say what the agent should do").max(2000),
  timezone: z.string().max(64).optional(),
});

/** One fast-model call that drafts an agent from a sentence. Nothing is saved. */
export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "customAgents");
  requireBuilder(ai);
  const input = await parseBody(request, body);
  if (!(await rateLimit(`agent-draft:${ctx.user.id}`, 20, 600)).ok)
    throw rateLimited("Slow down a moment");
  return json({ draft: await draftAgent(ctx, ai, input.description, input.timezone) });
});
