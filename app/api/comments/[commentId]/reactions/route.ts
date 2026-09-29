import { notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { toggleReaction } from "@/server/db/queries/comments";
import { comments } from "@/server/db/schema";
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
  const { emoji } = await parseBody(request, z.object({ emoji: z.string().min(1).max(16) }));
  return json({ added: await toggleReaction(commentId, user.id, emoji) });
});
