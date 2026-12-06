import { badRequest, rateLimited } from "@/lib/errors";
import { zId } from "@/lib/zod";
import { safeTimeZone } from "@/server/ai/agent/prompt";
import { draftSpec, streamAgentChat } from "@/server/ai/agents/chat";
import {
  agentInputSchema,
  cleanTriggers,
  getAgentFor,
  getAgentForEdit,
} from "@/server/ai/agents/store";
import { requireAi, requireBuilder } from "@/server/ai/config";
import { type RouteContext, parseBody, route } from "@/server/api/handler";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

const draftSchema = agentInputSchema
  .pick({ name: true, instructions: true, model: true, config: true, visibility: true })
  .partial({ name: true, instructions: true });

const body = z.object({
  prompt: z.string().trim().min(1, "Write something to ask").max(8000),
  threadId: zId.optional(),
  pageId: zId.optional(),
  /** The agent is shown in a page: the conversation is the viewer's own. */
  embed: z.boolean().optional(),
  /** The editor's unsaved version, for the test chat. Only someone who may edit the agent can send it. */
  draft: draftSchema.optional(),
  /** The browser's IANA time zone; one that isn't recognised is ignored. */
  timeZone: z
    .string()
    .max(64)
    .optional()
    .transform((v) => safeTimeZone(v) ?? undefined),
  /** Recent turns of the test chat. Long answers are common; each is cut to 4,000 characters when used. */
  turns: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(16_000) }))
    .max(8)
    .optional(),
});

/**
 * Talk to a custom agent, streamed. It acts as the person asking, further limited by the
 * agent's own scope. `agentId` may be "draft" for the test chat of an agent not yet saved.
 */
export const POST = route(async (request, { params }: RouteContext<{ agentId: string }>) => {
  const { agentId } = await params;
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "customAgents");
  const input = await parseBody(request, body);
  if (!(await rateLimit(`agent-run:${ctx.user.id}`, 40, 60)).ok)
    throw rateLimited("Slow down a moment");
  const isNew = agentId === "draft";
  if (isNew && !input.draft) throw badRequest("Nothing to test yet");

  if (input.draft) {
    requireBuilder(ai);
    const row = isNew ? null : await getAgentForEdit(ctx, agentId);
    cleanTriggers([]);
    const spec = draftSpec(
      ctx,
      row?.id ?? null,
      {
        name: input.draft.name ?? row?.name ?? "Draft",
        instructions: input.draft.instructions ?? row?.instructions ?? "",
        model: input.draft.model,
        config: input.draft.config,
        visibility: input.draft.visibility,
      },
      row?.createdBy ?? ctx.user.id,
    );
    return streamAgentChat({
      ctx,
      ai,
      row,
      draft: spec,
      prompt: input.prompt,
      pageId: input.pageId,
      turns: input.turns,
      timeZone: input.timeZone,
    });
  }
  const row = await getAgentFor(ctx, agentId);
  return streamAgentChat({
    ctx,
    ai,
    row,
    prompt: input.prompt,
    threadId: input.threadId,
    pageId: input.pageId,
    embed: input.embed,
    timeZone: input.timeZone,
  });
});
