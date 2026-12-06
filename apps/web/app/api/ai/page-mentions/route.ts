import { pageMentionSchema, startPageMention } from "@/server/ai/agents/page-mention";
import { json, parseBody, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/**
 * Sends an @mention of an agent written in a page: the person pressed Enter next to the chip.
 * Starts (or continues) the agent’s conversation with them, with the page open, as them, and
 * returns its id. See `startPageMention` for what is checked and in what order.
 */
export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const input = await parseBody(request, pageMentionSchema);
  return json(await startPageMention(ctx, input), { status: 202 });
});
