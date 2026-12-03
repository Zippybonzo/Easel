import { json, route } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { roomThinking } from "@/server/chat/rooms";

/** Agents working on a reply here, and what they're doing (for browsers without a socket). */
export const GET = route(async (_request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  return json(
    { thinking: await roomThinking(ctx, roomId) },
    { headers: { "cache-control": "no-store" } },
  );
});
