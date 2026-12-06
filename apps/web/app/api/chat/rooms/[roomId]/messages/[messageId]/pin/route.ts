import { json, parseBody, route } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { setPinned } from "@/server/chat/messages";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { roomId, messageId } = await params;
  const ctx = await requireChat();
  const { pinned } = await parseBody(request, z.object({ pinned: z.boolean() }));
  return json({ pinnedAt: await setPinned(ctx, roomId, messageId, pinned) });
});
