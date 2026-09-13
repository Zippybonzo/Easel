import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { resolveThread } from "@/server/db/queries/comments";
import { broadcastToPage } from "@/server/durable-objects/client";
import { requirePermission } from "@/server/permissions";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { commentId } = await params;
  const { user } = await requireAuthContext();
  const { pageId, resolved } = await parseBody(
    request,
    z.object({ pageId: z.string(), resolved: z.boolean() }),
  );
  await requirePermission(user, pageId, "comment");
  await resolveThread(pageId, commentId, user.id, resolved);
  await broadcastToPage(pageId, "comments_changed");
  return json({ ok: true });
});
