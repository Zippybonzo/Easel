import { json, route } from "@/server/api/handler";
import { availableAgents } from "@/server/chat/agents";
import { requireChat } from "@/server/chat/context";

/** Agents this person could bring into a room. */
export const GET = route(async () => {
  const ctx = await requireChat();
  return json({ agents: await availableAgents(ctx) });
});
