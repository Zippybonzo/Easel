import type { AiStreamEvent } from "@/ai/types";

const encoder = new TextEncoder();

/** One `AiStreamEvent` as a server-sent-events frame. */
export const sseFrame = (event: AiStreamEvent): Uint8Array =>
  encoder.encode(`data: ${JSON.stringify(event)}\n\n`);
