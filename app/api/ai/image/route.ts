import { zId } from "@/lib/zod";
import { requireAi } from "@/server/ai/config";
import { ASPECT_RATIOS, MAX_IMAGE_PROMPT, createAiImage } from "@/server/ai/images";
import { requireEditablePage } from "@/server/ai/writing";
import { json, parseBody, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

/**
 * Creates (or, with a reference, edits) one image for a page and stores it as a file. One
 * request, no stream: the provider answers with the whole picture.
 */

const body = z.object({
  pageId: zId,
  prompt: z.string().trim().min(1, "Describe the image you want").max(MAX_IMAGE_PROMPT),
  aspectRatio: z.enum(ASPECT_RATIOS).optional(),
  model: z.string().min(3).max(200).nullable().optional(),
  referenceFileId: zId.nullable().optional(),
});

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const input = await parseBody(request, body);
  const ai = await requireAi(ctx, "images");
  await requireEditablePage(ctx, input.pageId);
  const image = await createAiImage({
    ai,
    userId: ctx.user.id,
    workspaceId: ctx.workspace.id,
    user: ctx.user,
    prompt: input.prompt,
    aspectRatio: input.aspectRatio,
    pageId: input.pageId,
    model: input.model,
    referenceFileId: input.referenceFileId,
    signal: request.signal,
  });
  return json({ image });
});
