import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { requirePermission } from "@/server/permissions";
import { setCommenterSuggestions } from "@/server/suggestions/policy";
import { announce } from "@/server/suggestions/service";
import { z } from "zod";

/** "Commenters can suggest edits", on the page (a row's goes on its database). Full access. */
export const PATCH = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "full");
  const { commenterSuggestions } = await parseBody(
    request,
    z.object({ commenterSuggestions: z.boolean() }),
  );
  await setCommenterSuggestions(pageId, commenterSuggestions);
  await announce(pageId);
  return json({ commenterSuggestions });
});
