import { json, route } from "@/server/api/handler";
import { myGames } from "@/server/chat/activities/chess";
import { requireChat } from "@/server/chat/context";

/** The chess games this person is playing and whose move each is. */
export const GET = route(async () => {
  const ctx = await requireChat();
  return json(await myGames(ctx), { headers: { "cache-control": "no-store" } });
});
