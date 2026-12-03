import { json, parseBody, route } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { markRead, markUnreadFrom } from "@/server/chat/messages";
import { z } from "zod";

/** Marks the room read up to `seq`, or (`unread`) unread from `seq` on. */
export const POST = route(async (request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  const body = await parseBody(
    request,
    z.object({ seq: z.number().int().min(0), unread: z.boolean().optional() }),
  );
  if (body.unread) {
    await markUnreadFrom(ctx, roomId, body.seq);
    return json({ lastReadSeq: Math.max(0, body.seq - 1) });
  }
  return json({ lastReadSeq: await markRead(ctx, roomId, body.seq) });
});
