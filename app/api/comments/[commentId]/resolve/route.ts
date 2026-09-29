import { notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { resolveThread } from "@/server/db/queries/comments";
import { comments } from "@/server/db/schema";
import { broadcastToPage } from "@/server/durable-objects/client";
import { requirePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { commentId } = await params;
  const { user } = await requireAuthContext();
  const { pageId, resolved } = await parseBody(
    request,
    z.object({ pageId: z.string().optional(), resolved: z.boolean() }),
  );
  const comment = await db().query.comments.findFirst({ where: eq(comments.id, commentId) });
  if (!comment || (pageId && pageId !== comment.pageId)) throw notFound("Comment not found");
  await requirePermission(user, comment.pageId, "comment");
  await resolveThread(comment.pageId, comment.threadId, user.id, resolved);
  await broadcastToPage(comment.pageId, "comments_changed");
  return json({ ok: true });
});
