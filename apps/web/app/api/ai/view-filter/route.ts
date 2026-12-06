import { badRequest, rateLimited } from "@/lib/errors";
import { validTimeZone } from "@/lib/personal-format";
import { requireAi } from "@/server/ai/config";
import { suggestViewFilter } from "@/server/ai/view-filter";
import { json, parseBody, route } from "@/server/api/handler";
import { loadProperties, loadView, viewHostOf } from "@/server/db/queries/database";
import { requirePermission } from "@/server/permissions";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

const NOTHING_MESSAGE =
  "Couldn’t turn that into filters for this view. Try naming a property, like “Status is Done”.";

/**
 * Turns a sentence into filters and sorts for a view. Nothing is saved here: the browser applies
 * the answer with its ordinary view update, so it is undoable and saved like a manual change.
 * Anyone who can see the view may ask, since a viewer can filter their own copy of it.
 */
export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "autofill");
  const body = await parseBody(
    request,
    z.object({
      viewId: z.string().min(1).max(64),
      request: z.string().trim().min(2).max(500),
      /** The viewer's time zone, so “today” and “this week” mean their today. */
      timezone: z.string().max(64).refine(validTimeZone, "Unknown time zone").nullable().optional(),
    }),
  );
  const view = await loadView(body.viewId);
  if (view.layout === "dashboard" || view.layout === "form")
    throw badRequest("This view has no filters");
  // The view's host, and the data source it shows (a linked view can show another database).
  await requirePermission(ctx.user, viewHostOf(view), "view");
  await requirePermission(ctx.user, view.databaseId, "view");
  const limit = await rateLimit(`ai-view-filter:${ctx.user.id}`, 20, 60);
  if (!limit.ok) throw rateLimited("That’s a lot of filters at once. Try again in a minute.");

  const result = await suggestViewFilter({
    ai,
    userId: ctx.user.id,
    properties: await loadProperties(view.databaseId),
    request: body.request,
    timezone: body.timezone,
  });
  if (!result.filter && !result.sorts.length)
    return json({
      applied: false,
      message: result.skipped[0]
        ? `${result.skipped[0]} Try naming a property, like “Status is Done”.`
        : NOTHING_MESSAGE,
      filter: null,
      sorts: [],
      explanation: "",
      skipped: result.skipped,
    });
  return json({ applied: true, message: null, ...result });
});
