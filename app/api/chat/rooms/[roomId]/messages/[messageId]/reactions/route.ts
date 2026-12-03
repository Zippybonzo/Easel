import { json, parseBody, route } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { toggleReaction } from "@/server/chat/messages";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { roomId, messageId } = await params;
  const ctx = await requireChat();
  const { emoji, on } = await parseBody(
    request,
    z.object({ emoji: z.string().min(1).max(32), on: z.boolean() }),
  );
  return json({ reactions: await toggleReaction(ctx, roomId, messageId, emoji, on) });
});
