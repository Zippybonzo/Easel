import { json, parseBody, route } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { pollRoom } from "@/server/chat/poll";
import { z } from "zod";

/**
 * The no-WebSocket way to stay in a room: a heartbeat that says "I'm here" and returns how many
 * others are, plus anything newer than `after`. Clients call it slowly while alone and every
 * few seconds only while someone else is in the room (src/ui/chat/realtime.ts).
 */
export const POST = route(async (request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  const body = await parseBody(
    request,
    z.object({
      client: z
        .number()
        .int()
        .min(1)
        .max(2 ** 31),
      after: z.number().int().min(0),
      leave: z.boolean().optional(),
      announce: z.boolean().optional(),
    }),
  );
  return json(await pollRoom(ctx, roomId, body), { headers: { "cache-control": "no-store" } });
});
