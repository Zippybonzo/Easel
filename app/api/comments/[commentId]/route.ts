import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { deleteComment, updateComment } from "@/server/db/queries/comments";
import { z } from "zod";

export const PATCH = route(async (request, { params }) => {
  const { commentId } = await params;
  const { user } = await requireAuthContext();
  const { body } = await parseBody(request, z.object({ body: z.array(z.any()) }));
  await updateComment(commentId, body, user.id);
  return json({ ok: true });
});

export const DELETE = route(async (_request, { params }) => {
  const { commentId } = await params;
  const { user } = await requireAuthContext();
  await deleteComment(commentId, user.id);
  return json({ ok: true });
});
