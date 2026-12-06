import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { pagePeople, queuePageMention } from "@/server/notifications/people";
import { requirePermission } from "@/server/permissions";
import { z } from "zod";

/** Who is around this page (mentioned, commenting, shared with), to rank person pickers. */
export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  return json(await pagePeople(pageId));
});

/**
 * A person was just picked from the editor's `@` menu. The notification waits a minute and is
 * only sent if the mention is still in the page by then.
 */
export const POST = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "edit");
  const input = await parseBody(
    request,
    z.object({ userId: z.string().min(1).max(64), blockId: z.string().min(1).max(64) }),
  );
  const queued = await queuePageMention({ pageId, actorId: user.id, ...input });
  return json({ queued });
});
