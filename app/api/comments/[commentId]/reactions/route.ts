import { notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { MAX_EMOJI_LENGTH, toggleReaction } from "@/server/db/queries/comments";
import { comments } from "@/server/db/schema";
import { broadcastToPage } from "@/server/durable-objects/client";
import { requirePermission } from "@/server/permissions";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { commentId } = await params;
  const { user } = await requireAuthContext();
  const comment = await db().query.comments.findFirst({
    where: and(eq(comments.id, commentId), isNull(comments.deletedAt)),
  });
  if (!comment) throw notFound("Comment not found");
  await requirePermission(user, comment.pageId, "comment");
  const { emoji } = await parseBody(
    request,
    z.object({ emoji: z.string().min(1).max(MAX_EMOJI_LENGTH) }),
  );
  const added = await toggleReaction(commentId, user.id, emoji);
  await broadcastToPage(comment.pageId, "comments_changed");
  return json({ added });
});
