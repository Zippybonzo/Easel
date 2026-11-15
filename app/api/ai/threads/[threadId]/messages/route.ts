import { AI_EFFORTS } from "@/ai/types";
import { prepareChatTurn, streamChatTurn } from "@/server/ai/agent/chat";
import { sseResponse } from "@/server/ai/complete";
import { requireAi } from "@/server/ai/config";
import { parseBody, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

const body = z.object({
  prompt: z.string().trim().min(1).max(20_000),
  model: z.string().min(3).max(200).nullable().optional(),
  mode: z.enum(["ask", "research"]).default("ask"),
  pageId: z.string().max(64).nullable().optional(),
  selection: z.string().max(20_000).nullable().optional(),
  skillId: z.string().max(64).nullable().optional(),
  mentions: z.array(z.string().max(64)).max(8).optional(),
  agentId: z.string().max(64).nullable().optional(),
  effort: z.enum(AI_EFFORTS).nullable().optional(),
});

/**
 * Sends a message and streams the reply (`text/event-stream` of `AiStreamEvent`s). Post to
 * `/api/ai/threads/new/messages` to start a conversation: the first event is a `meta` with
 * its id, and a `meta` with its title follows the answer.
 */
export const POST = route(async (request, { params }) => {
  const { threadId } = await params;
  const ctx = await requireWorkspaceContext();
  const input = await parseBody(request, body);
  const ai = await requireAi(ctx, input.mode === "research" ? "research" : "agent");
  const turn = {
    ai,
    actor: { user: ctx.user, role: ctx.role },
    threadId: threadId === "new" ? ("new" as const) : threadId,
    prompt: input.prompt,
    model: input.model ?? null,
    mode: input.mode ?? ("ask" as const),
    pageId: input.pageId ?? null,
    selection: input.selection ?? null,
    skillId: input.skillId ?? null,
    mentions: input.mentions,
    agentId: input.agentId ?? null,
    effort: input.effort ?? null,
  };
  // Errors before the stream starts (not your thread, AI off) are ordinary JSON responses.
  const prepared = await prepareChatTurn(turn);
  return sseResponse((signal) => streamChatTurn(turn, prepared, signal), {
    signal: request.signal,
  });
});
