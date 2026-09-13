import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { createComment, listComments } from "@/server/db/queries/comments";
import { broadcastToPage } from "@/server/durable-objects/client";
import { requirePermission } from "@/server/permissions";
import { z } from "zod";

const body = z.object({
  threadId: z.string().optional(),
  parentCommentId: z.string().nullable().optional(),
  body: z.array(z.any()),
  blockId: z.string().nullable().optional(),
  markId: z.string().nullable().optional(),
});

export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  return json({ comments: await listComments(pageId) });
});

export const POST = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "comment");
  const input = await parseBody(request, body);
  const comment = await createComment({ ...input, pageId, authorId: user.id });
  await broadcastToPage(pageId, "comments_changed");
  return json({ comment }, { status: 201 });
});
