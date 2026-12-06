"use client";

import { ApiError, workspaceHeaders } from "@/lib/fetcher";
import { readStorage, writeStorage } from "@/lib/storage";
import type { AiModelRef } from "./types";

/**
 * Making a picture from the browser: one request to `/api/ai/image`, read as a stream so a
 * slow model never looks like a dead connection, and so "busy, trying again" or "trying another
 * model" can be shown while it works. Used by "AI image", "Edit with AI" and the image block.
 */

export type MadeImage = {
  fileId: string;
  url: string;
  name: string;
  model: string;
  modelName: string;
  fellBackFrom?: { id: string; name: string };
};

export type ImageRequestInput = {
  pageId: string;
  prompt: string;
  aspectRatio?: string;
  model?: string | null;
  referenceFileId?: string | null;
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
};

type StreamEvent =
  | { t: "progress"; message: string }
  | { t: "image"; image: MadeImage }
  | { t: "error"; code: string; message: string };

export async function requestImage(input: ImageRequestInput): Promise<MadeImage> {
  const { signal, onProgress, ...json } = input;
  const res = await fetch("/api/ai/image", {
    method: "POST",
    headers: {
      ...workspaceHeaders(),
      "content-type": "application/json",
      accept: "text/event-stream",
    },
    body: JSON.stringify(json),
    signal,
  });
  if (!res.ok || !res.body) {
    // Refused before it started (no access, AI off, a bad prompt): the usual JSON error.
    const data = (await res.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    const err = data?.error ?? {};
    throw new ApiError(
      res.status,
      err.code ?? "internal",
      err.message ?? "The image couldn’t be made just now. Try again.",
    );
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut = buffer.indexOf("\n\n");
    while (cut !== -1) {
      const chunk = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      cut = buffer.indexOf("\n\n");
      const data = chunk
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n");
      if (!data) continue;
      let event: StreamEvent;
      try {
        event = JSON.parse(data) as StreamEvent;
      } catch {
        continue;
      }
      if (event.t === "progress") onProgress?.(event.message);
      else if (event.t === "image") return event.image;
      else if (event.t === "error") throw new ApiError(502, event.code, event.message);
    }
  }
  throw new ApiError(502, "network", "The connection dropped before the image arrived. Try again.");
}

/**
 * The image model someone last chose in this workspace, remembered in their browser so a pick
 * sticks from one picture to the next. Falls back to the workspace's default (or the first one)
 * when the remembered model is no longer offered.
 */
const modelKey = () =>
  `easel:image-model:${workspaceHeaders()["x-easel-workspace"] ?? "workspace"}`;

export function rememberedImageModel(models: AiModelRef[], fallback: string | null): string | null {
  const saved = readStorage(modelKey());
  if (saved && models.some((m) => m.id === saved)) return saved;
  if (fallback && models.some((m) => m.id === fallback)) return fallback;
  return models[0]?.id ?? null;
}

export function rememberImageModel(model: string | null): void {
  if (model) writeStorage(modelKey(), model);
}

/** The shapes offered when making a picture. */
export const IMAGE_SHAPES = [
  { id: "1:1", label: "Square", w: 1, h: 1 },
  { id: "16:9", label: "Wide", w: 16, h: 9 },
  { id: "4:3", label: "Landscape", w: 4, h: 3 },
  { id: "3:4", label: "Portrait", w: 3, h: 4 },
  { id: "9:16", label: "Tall", w: 9, h: 16 },
] as const;
export type ImageShapeId = (typeof IMAGE_SHAPES)[number]["id"];
