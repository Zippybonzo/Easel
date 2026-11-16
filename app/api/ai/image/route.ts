import { zId } from "@/lib/zod";
import { SSE_HEADERS, streamErrorEvent } from "@/server/ai/complete";
import { requireAi } from "@/server/ai/config";
import {
  ASPECT_RATIOS,
  type GeneratedPageImage,
  MAX_IMAGE_PROMPT,
  createAiImage,
} from "@/server/ai/images";
import { requireEditablePage } from "@/server/ai/writing";
import { json, parseBody, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

/**
 * Creates (or, with a reference, edits) one image for a page and stores it as a file.
 *
 * By default one request and one JSON answer. A browser that sends `Accept: text/event-stream`
 * gets the same answer as the last event of a stream instead, with a comment every few
 * seconds so nothing between gives up on a quiet connection while a slow model draws, and a
 * `progress` event when the server tries again or turns to another model.
 */

const body = z.object({
  pageId: zId,
  prompt: z.string().trim().min(1, "Describe the image you want").max(MAX_IMAGE_PROMPT),
  aspectRatio: z.enum(ASPECT_RATIOS).optional(),
  model: z.string().min(3).max(200).nullable().optional(),
  referenceFileId: zId.nullable().optional(),
});

/** What the stream carries, one JSON object per `data:` frame. */
export type ImageStreamEvent =
  | { t: "progress"; message: string }
  | { t: "image"; image: GeneratedPageImage }
  | { t: "error"; code: string; message: string };

const HEARTBEAT_MS = 10_000;
const encoder = new TextEncoder();
const frame = (event: ImageStreamEvent) => encoder.encode(`data: ${JSON.stringify(event)}\n\n`);

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const input = await parseBody(request, body);
  const ai = await requireAi(ctx, "images");
  await requireEditablePage(ctx, input.pageId);
  const make = (onProgress?: (progress: { message: string }) => void) =>
    createAiImage({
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
      onProgress,
    });

  if (!request.headers.get("accept")?.includes("text/event-stream"))
    return json({ image: await make() });

  let closed = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (bytes: Uint8Array) => {
        if (closed) return;
        try {
          controller.enqueue(bytes);
        } catch {
          closed = true;
        }
      };
      const end = () => {
        if (heartbeat) clearInterval(heartbeat);
        if (closed) return;
        closed = true;
        controller.close();
      };
      heartbeat = setInterval(() => send(encoder.encode(": ping\n\n")), HEARTBEAT_MS);
      make((progress) => send(frame({ t: "progress", message: progress.message })))
        .then((image) => send(frame({ t: "image", image })))
        .catch((error) => {
          if (request.signal.aborted) return;
          const event = streamErrorEvent(error);
          if (event.t === "error")
            send(frame({ t: "error", code: event.code, message: event.message }));
        })
        .finally(end);
    },
    cancel() {
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
    },
  });
  return new Response(stream, { headers: SSE_HEADERS });
});
