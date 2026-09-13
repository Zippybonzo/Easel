import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { toggleReaction } from "@/server/db/queries/comments";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { commentId } = await params;
  const { user } = await requireAuthContext();
  const { emoji } = await parseBody(request, z.object({ emoji: z.string().min(1).max(16) }));
  return json({ added: await toggleReaction(commentId, user.id, emoji) });
});
