import { timeZoneInput } from "@/server/ai/agent/chat";
import { runAgent } from "@/server/ai/agent/run";
import { sseResponse } from "@/server/ai/complete";
import { modelFor, requireAi } from "@/server/ai/config";
import { parseBody, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

const INSTRUCTIONS = `You are answering a question typed into the search box. Search, read at most the two or three best pages, then answer in 1–4 sentences (or a short list), citing every claim [n]. If the workspace doesn't answer it, say so in one sentence. Never create or change anything.`;

/**
 * Ask in search: a lean answer path for the quick switcher. Search and read only, a small step
 * cap, nothing stored; billed as `qa`.
 */
export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "qa");
  const { question, pageId, timeZone } = await parseBody(
    request,
    z.object({
      question: z.string().trim().min(2).max(500),
      pageId: z.string().max(64).nullable().optional(),
      timeZone: timeZoneInput,
    }),
  );
  const model = modelFor(ai, "agent");
  return sseResponse(
    (signal) =>
      (async function* () {
        yield* runAgent({
          ai,
          actor: { user: ctx.user, role: ctx.role },
          kind: "qa",
          trigger: "chat",
          model,
          instructions: INSTRUCTIONS,
          prompt: question,
          toolsets: ["search", "read"],
          // A question typed into search is answered from the workspace, not from old chats.
          omitTools: ["search_messages"],
          timeZone,
          pageId: pageId ?? null,
          maxSteps: 4,
          signal,
        });
      })(),
    { signal: request.signal },
  );
});
