import { json, route } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { leaveRoom } from "@/server/chat/rooms";

export const POST = route(async (_request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  await leaveRoom(ctx, roomId);
  return json({ ok: true });
});
