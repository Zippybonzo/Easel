import {
  FORMATS,
  LANGUAGES,
  MAX_INSTRUCTION_CHARS,
  MAX_SELECTION_CHARS,
  SHAPES,
  TONES,
  WRITING_ACTIONS,
} from "@/editor/ai/actions";
import { badRequest } from "@/lib/errors";
import { zId } from "@/lib/zod";
import { streamText } from "@/server/ai/complete";
import { modelFor, requireAi } from "@/server/ai/config";
import {
  buildWritingPrompt,
  needsInstruction,
  needsSelection,
  requireEditablePage,
} from "@/server/ai/writing";
import { parseBody, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

/**
 * The editor's writing tools and AI blocks: one streamed reply per request, on the workspace's
 * fast model. The browser sends the selection and a slice of the page it already has; the
 * server caps both again, reads only the page's title itself, and checks the person can edit
 * the page before anything reaches a model.
 */

// Generous transport limits; the prompt builder applies the real caps.
const text = (max: number) => z.string().max(max).optional();

const body = z.object({
  pageId: zId,
  action: z.enum(WRITING_ACTIONS),
  selection: z
    .string()
    .max(
      MAX_SELECTION_CHARS,
      "That’s more text than AI can rework at once. Select less and try again.",
    )
    .optional(),
  context: text(60_000),
  before: text(20_000),
  instruction: text(MAX_INSTRUCTION_CHARS),
  previous: text(MAX_SELECTION_CHARS * 2),
  tone: z.enum(TONES).optional(),
  language: z.enum(LANGUAGES).optional(),
  format: z.enum(FORMATS).optional(),
  shape: z.enum(SHAPES).optional(),
  today: z.string().max(40).optional(),
});

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const input = await parseBody(request, body);
  const block = input.action === "block";
  const ai = await requireAi(ctx, block ? "blocks" : "writing");
  const page = await requireEditablePage(ctx, input.pageId);

  if (needsSelection(input.action) && !input.selection?.trim())
    throw badRequest("Select some text first");
  if (input.action === "reformat" && !input.format) throw badRequest("Choose a format first");
  if (needsInstruction(input.action) && !input.instruction?.trim())
    throw badRequest("Say what you would like AI to write");
  if (input.action === "refine" && !input.previous?.trim())
    throw badRequest("There is nothing to rework yet");

  const prompt = buildWritingPrompt({ ...input, pageTitle: page.title });
  return streamText({
    ai,
    kind: block ? "block" : "writing",
    userId: ctx.user.id,
    model: modelFor(ai, "fast"),
    messages: prompt.messages,
    maxTokens: prompt.maxTokens,
    temperature: prompt.temperature,
    signal: request.signal,
  });
});
