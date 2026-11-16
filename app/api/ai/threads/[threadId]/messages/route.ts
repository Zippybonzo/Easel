import { AI_EFFORTS } from "@/ai/types";
import { conflict } from "@/lib/errors";
import { prepareChatTurn, streamChatTurn, timeZoneInput } from "@/server/ai/agent/chat";
import { SSE_HEADERS, sseResponse } from "@/server/ai/complete";
import { requireAi } from "@/server/ai/config";
import { threadRunLive } from "@/server/ai/run-live";
import { parseBody, route } from "@/server/api/handler";
import { agentRunStub } from "@/server/durable-objects/client";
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
  timeZone: timeZoneInput,
  retry: z.boolean().optional(),
  /** Files attached to the message (uploaded first, through `/api/files`). */
  attachments: z.array(z.string().max(64)).max(6).optional(),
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
    timeZone: input.timeZone,
    retry: input.retry ?? false,
    attachments: input.attachments,
  };
  // A reply already being written takes extra messages as interjections instead (see
  // `../interject`); starting a second run beside it would write over the first.
  // Asked of D1 first, so sending into a quiet conversation doesn't wake its object just to
  // hear that nothing is running (see `run-live.ts`).
  if (turn.threadId !== "new" && !turn.retry && agentRunStub(turn.threadId))
    if (await threadRunLive(ctx.workspace.id, turn.threadId))
      throw conflict("This conversation is still answering.");
  // Errors before the stream starts (not your thread, AI off) are ordinary JSON responses.
  const prepared = await prepareChatTurn(turn);
  // The run happens in the conversation's own object, so a refresh or a closed tab doesn't end
  // it; this request only watches. (Without the binding it runs inline, tied to this request.)
  const stub = agentRunStub(prepared.thread.id);
  if (stub) {
    const res = await stub.fetch("https://do/start", {
      method: "POST",
      body: JSON.stringify({ turn, prepared }),
    });
    if (res.status === 409) throw conflict("This conversation is still answering.");
    return new Response(res.body, { headers: SSE_HEADERS });
  }
  return sseResponse((signal) => streamChatTurn(turn, prepared, signal), {
    signal: request.signal,
  });
});
