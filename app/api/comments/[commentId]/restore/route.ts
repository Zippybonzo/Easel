import { forbidden, notFound } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { restoreComment } from "@/server/db/queries/comments";
import { comments } from "@/server/db/schema";
import { broadcastToPage } from "@/server/durable-objects/client";
import { requirePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";

/** Undo for deleting a comment or a thread. The same people who may delete it may restore it. */
export const POST = route(async (_request, { params }) => {
  const { commentId } = await params;
  const { user } = await requireAuthContext();
  const comment = await db().query.comments.findFirst({ where: eq(comments.id, commentId) });
  if (!comment?.deletedAt) throw notFound("Comment not found");
  const level = await requirePermission(user, comment.pageId, "comment");
  if (comment.authorId !== user.id && level !== "full")
    throw forbidden("Only the author or someone with full access can restore this comment");
  await restoreComment(commentId);
  await broadcastToPage(comment.pageId, "comments_changed");
  return json({ ok: true });
});
