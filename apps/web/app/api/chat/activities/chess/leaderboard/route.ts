import { json, route } from "@/server/api/handler";
import { leaderboard } from "@/server/chat/activities/chess";
import { requireChat } from "@/server/chat/context";

/** The workspace's chess rankings. */
export const GET = route(async () => {
  const ctx = await requireChat();
  return json(await leaderboard(ctx), { headers: { "cache-control": "no-store" } });
});
