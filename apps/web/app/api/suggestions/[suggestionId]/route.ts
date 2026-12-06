import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { announce, resolve } from "@/server/suggestions/service";
import { z } from "zod";

/** Accept or reject a suggestion; the author rejecting their own withdraws it. */
export const POST = route(async (request, { params }) => {
  const { suggestionId } = await params;
  const { user } = await requireAuthContext();
  const { action } = await parseBody(request, z.object({ action: z.enum(["accept", "reject"]) }));
  const result = await resolve(user, suggestionId, action);
  await announce(result.suggestion.pageId);
  return json({ status: result.status });
});
