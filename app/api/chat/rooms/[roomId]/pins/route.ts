import { json, route } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { listPinned } from "@/server/chat/messages";

export const GET = route(async (_request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  return json(await listPinned(ctx, roomId), { headers: { "cache-control": "no-store" } });
});
