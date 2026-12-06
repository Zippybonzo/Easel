import { zId } from "@/lib/zod";
import { generateText } from "@/server/ai/complete";
import { modelFor, requireAi } from "@/server/ai/config";
import { buildThreadPrompt, loadThread, requireReadablePage } from "@/server/ai/summaries";
import { json, parseBody, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

/**
 * "Summarise thread" in comments: what was raised, decided and left open in one thread. The
 * person must be able to see the page's comments (the same `view` check the comments route
 * makes). The thread is loaded here, never taken from the browser, so what the model reads is
 * what is on the page. The summary is returned, not saved: it is never a comment.
 */

const body = z.object({
  pageId: zId,
  threadId: z.string().min(1).max(64),
  today: z.string().max(40).optional(),
});

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const input = await parseBody(request, body);
  const ai = await requireAi(ctx, "writing");
  const page = await requireReadablePage(ctx, ai, input.pageId);
  const thread = await loadThread(page.id, input.threadId);
  if (thread.comments.filter((c) => c.text).length < 2) return json({ text: "", empty: true });

  const prompt = buildThreadPrompt({ pageTitle: page.title, thread, today: input.today });
  const { text } = await generateText({
    ai,
    kind: "helper",
    userId: ctx.user.id,
    model: modelFor(ai, "fast"),
    messages: prompt.messages,
    maxTokens: prompt.maxTokens,
    temperature: prompt.temperature,
    signal: request.signal,
  });
  return json({ text, empty: false });
});
