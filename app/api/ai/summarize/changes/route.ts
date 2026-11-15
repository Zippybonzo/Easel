import { zId } from "@/lib/zod";
import { generateText } from "@/server/ai/complete";
import { modelFor, requireAi } from "@/server/ai/config";
import {
  loadVersionPair,
  planChangesSummary,
  requireReadablePage,
  versionSide,
} from "@/server/ai/summaries";
import { json, parseBody, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

/**
 * "Summarise changes" in page history: what changed between two saved versions of a page (or
 * a saved version and the page as it is now), in a few plain bullets. The person must be able
 * to open the page's history (the same `view` check the versions routes make). The model sees
 * a compact list of the blocks that changed, not the two pages, and a pair with nothing to
 * explain is answered without a model call.
 */

const body = z.object({
  pageId: zId,
  /** The version being looked at: a saved version's id, or "current". */
  versionId: z.string().min(1).max(64),
  /** What it is compared with: the version before it (or "current"). */
  againstId: z.string().min(1).max(64),
});

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const input = await parseBody(request, body);
  const ai = await requireAi(ctx, "writing");
  const page = await requireReadablePage(ctx, ai, input.pageId);
  const { earlier, later } = await loadVersionPair(page.id, input.versionId, input.againstId);

  const plan = planChangesSummary({
    pageTitle: page.title,
    earlier: versionSide(earlier),
    later: versionSide(later),
  });
  if ("local" in plan) return json(plan.local);

  const { text } = await generateText({
    ai,
    kind: "helper",
    userId: ctx.user.id,
    model: modelFor(ai, "fast"),
    messages: plan.prompt.messages,
    maxTokens: plan.prompt.maxTokens,
    temperature: plan.prompt.temperature,
    signal: request.signal,
  });
  return json({ text, local: false });
});
