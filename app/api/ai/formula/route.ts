import { rateLimited } from "@/lib/errors";
import { requireAi } from "@/server/ai/config";
import { suggestFormula } from "@/server/ai/formula-help";
import { json, parseBody, route } from "@/server/api/handler";
import { propertyMap } from "@/server/db/queries/database";
import { requirePermission } from "@/server/permissions";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

/** Writes or fixes a formula from a description. Returns one that is known to compile. */
export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "autofill");
  const body = await parseBody(
    request,
    z.object({
      databaseId: z.string().min(1).max(64),
      propertyId: z.string().min(1).max(64).nullable().optional(),
      request: z.string().trim().min(2).max(1000),
      current: z.string().max(4000).nullable().optional(),
    }),
  );
  await requirePermission(ctx.user, body.databaseId, "edit");
  const limit = await rateLimit(`ai-formula:${ctx.user.id}`, 20, 60);
  if (!limit.ok) throw rateLimited("That’s a lot of formulas at once. Try again in a minute.");
  const props = await propertyMap(body.databaseId);
  return json(
    await suggestFormula({
      ai,
      userId: ctx.user.id,
      properties: [...props.values()],
      propertyId: body.propertyId,
      request: body.request,
      current: body.current,
    }),
  );
});
