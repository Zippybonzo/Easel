import { badRequest, rateLimited } from "@/lib/errors";
import { requireAi } from "@/server/ai/config";
import { draftDatabase } from "@/server/ai/database-draft";
import { json, parseBody, route } from "@/server/api/handler";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

/**
 * Proposes a database from a description, or changes the previous proposal when one is sent.
 * Returns a validated spec only: nothing is written until the person creates it.
 */
export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "autofill");
  const body = await parseBody(
    request,
    z.object({
      description: z.string().trim().min(2).max(1000),
      previous: z.unknown().optional(),
    }),
  );
  // A draft is a few kilobytes; anything much bigger is not one.
  if (body.previous !== undefined && JSON.stringify(body.previous).length > 40_000)
    throw badRequest("That draft is too large to change.");
  const limit = await rateLimit(`ai-database-draft:${ctx.user.id}`, 20, 60);
  if (!limit.ok) throw rateLimited("That’s a lot of drafts at once. Try again in a minute.");
  const { template } = await draftDatabase({
    ai,
    userId: ctx.user.id,
    description: body.description,
    previous: body.previous,
  });
  return json({ template });
});
