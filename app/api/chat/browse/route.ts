import { json, route } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { browseChannels } from "@/server/chat/rooms";

export const GET = route(async () => {
  const ctx = await requireChat();
  return json(await browseChannels(ctx), { headers: { "cache-control": "no-store" } });
});
