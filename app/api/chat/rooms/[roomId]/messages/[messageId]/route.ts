import { json, parseBody, route } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { deleteMessage, editMessage } from "@/server/chat/messages";
import { z } from "zod";

export const PATCH = route(async (request, { params }) => {
  const { roomId, messageId } = await params;
  const ctx = await requireChat();
  const { body } = await parseBody(request, z.object({ body: z.string().min(1).max(5000) }));
  return json({ message: await editMessage(ctx, roomId, messageId, body) });
});

export const DELETE = route(async (_request, { params }) => {
  const { roomId, messageId } = await params;
  const ctx = await requireChat();
  await deleteMessage(ctx, roomId, messageId);
  return json({ ok: true });
});
