import { forbidden, notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import type { SessionUser } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { deleteComment, updateComment } from "@/server/db/queries/comments";
import { comments } from "@/server/db/schema";
import { broadcastToPage } from "@/server/durable-objects/client";
import { requirePermission } from "@/server/permissions";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";

async function commentOnVisiblePage(user: SessionUser, commentId: string) {
  const comment = await db().query.comments.findFirst({
    where: and(eq(comments.id, commentId), isNull(comments.deletedAt)),
  });
  if (!comment) throw notFound("Comment not found");
  const level = await requirePermission(user, comment.pageId, "comment");
  return { comment, level };
}

export const PATCH = route(async (request, { params }) => {
  const { commentId } = await params;
  const { user } = await requireAuthContext();
  const { comment } = await commentOnVisiblePage(user, commentId);
  if (comment.authorId !== user.id) throw forbidden("You can only edit your own comments");
  const { body } = await parseBody(request, z.object({ body: z.array(z.any()) }));
  await updateComment(commentId, body, user.id);
  await broadcastToPage(comment.pageId, "comments_changed");
  return json({ ok: true });
});

export const DELETE = route(async (_request, { params }) => {
  const { commentId } = await params;
  const { user } = await requireAuthContext();
  const { comment, level } = await commentOnVisiblePage(user, commentId);
  if (comment.authorId !== user.id && level !== "full")
    throw forbidden("Only the author or someone with full access can delete this comment");
  const { threadDeleted } = await deleteComment(commentId);
  await broadcastToPage(comment.pageId, "comments_changed");
  return json({ ok: true, threadDeleted });
});
