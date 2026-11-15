import type { AiModelRef } from "@/ai/types";
import { AppError, badRequest, notFound } from "@/lib/errors";
import type { SessionUser } from "../auth/session";
import { all } from "../db/client";
import {
  canReadFile,
  fileObjectKey,
  getFile,
  getObject,
  isImage,
  presignGet,
  uploadDirect,
} from "../files";
import { getQuotas } from "../tenancy/workspaces";
import { bill } from "./complete";
import type { ResolvedAi } from "./config";
import { modelFor } from "./config";
import { type ImageRequest, generateImage } from "./openrouter";

/**
 * Image generation for pages: one call to the provider, the picture stored through the normal
 * file pipeline (quota, R2 key, `files` row, thumbnail variants), and a file id an image block
 * can show. Used by the editor's "AI image" and "Edit with AI", and by agents as a tool.
 */

export const ASPECT_RATIOS = ["1:1", "16:9", "4:3", "3:2", "3:4", "2:3", "9:16"] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number] & NonNullable<ImageRequest["aspectRatio"]>;

export const MAX_IMAGE_PROMPT = 1_000;
/** The most a reference image may weigh when it has to travel inline. */
const MAX_INLINE_REFERENCE = 4 * 1024 * 1024;
/** What a generated image is assumed to weigh before it exists, for the quota check. */
const EXPECTED_IMAGE_BYTES = 3 * 1024 * 1024;

export type GeneratedPageImage = {
  fileId: string;
  /** Where an image block points: `/api/files/<id>`. */
  url: string;
  /** A file name made from the prompt; also used as the image's alt text. */
  name: string;
  mime: string;
  model: string;
};

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

/** "A watercolour fox in the snow" → "A watercolour fox in the snow.png" (file-name safe). */
export function imageFileName(prompt: string, mime: string): string {
  let words = prompt
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (words.length > 80) words = words.slice(0, 80).replace(/\s+\S*$/, "");
  return `${words || "AI image"}.${EXTENSIONS[mime] ?? "png"}`;
}

/** Image models in the grant that can also take a picture in, so they can edit one. */
export const editingModels = (models: AiModelRef[]): AiModelRef[] =>
  models.filter((m) => m.imageOut && m.vision);

function chooseModel(ai: ResolvedAi, requested: string | null | undefined, editing: boolean) {
  const offered = ai.models.image;
  if (requested && !offered.some((m) => m.id === requested))
    throw badRequest("That image model isn’t offered in this workspace");
  if (!editing) return modelFor(ai, "image", requested);
  const editors = editingModels(offered);
  const pick = editors.find((m) => m.id === requested) ?? editors[0];
  if (!pick) throw badRequest("None of this workspace’s image models can edit pictures");
  return pick.id;
}

async function assertRoomForImage(workspaceId: string): Promise<void> {
  const quotas = await getQuotas(workspaceId);
  const used = await all<{ bytes: number }>(
    "SELECT COALESCE(SUM(size),0) AS bytes FROM files WHERE workspace_id = ? AND kind = 'upload' AND status = 'ready'",
    [workspaceId],
  );
  if ((used[0]?.bytes ?? 0) + EXPECTED_IMAGE_BYTES > quotas.storageBytes)
    throw badRequest("The workspace storage quota is full, so there’s no room for a new image");
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step)
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(binary);
}

/**
 * A picture the provider can read: a short-lived signed link when R2 can sign one (no bytes
 * pass through the Worker), otherwise the image inline. Only files the person can read.
 */
async function referenceFor(
  user: SessionUser,
  workspaceId: string,
  fileId: string,
): Promise<string> {
  const file = await getFile(fileId);
  if (!file || file.workspaceId !== workspaceId || !isImage(file.mime))
    throw notFound("That image could not be found");
  if (!(await canReadFile(user, file)).allowed) throw notFound("That image could not be found");
  const key = fileObjectKey(file, "large") ?? fileObjectKey(file);
  if (!key) throw notFound("That image could not be found");
  const signed = await presignGet(key, 600);
  if (signed && /^https:\/\//.test(signed)) return signed;
  const object = await getObject(key);
  if (!object) throw notFound("That image could not be found");
  if (object.size > MAX_INLINE_REFERENCE)
    throw badRequest("That image is too large to edit with AI. Try a smaller one.");
  const bytes = new Uint8Array(await object.arrayBuffer());
  return `data:${file.mime};base64,${bytesToBase64(bytes)}`;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type CreateImageInput = {
  ai: ResolvedAi;
  userId: string;
  workspaceId: string;
  prompt: string;
  aspectRatio?: AspectRatio | null;
  /** The page the image is for. Callers check the person can edit it. */
  pageId: string;
  /** A model id from the workspace's image models; the default when absent. */
  model?: string | null;
  /** Edit this image (a file id) rather than start from nothing. Needs `user` to check access. */
  referenceFileId?: string | null;
  user?: SessionUser;
  signal?: AbortSignal;
};

/**
 * Generates one image and stores it as a file. A plain function so agents can call it as a
 * tool: `createAiImage({ ai, userId, workspaceId, prompt, aspectRatio, pageId })`.
 */
export async function createAiImage(input: CreateImageInput): Promise<GeneratedPageImage> {
  const prompt = input.prompt.trim().slice(0, MAX_IMAGE_PROMPT);
  if (!prompt) throw badRequest("Describe the image you want");
  if (input.ai.workspaceId !== input.workspaceId) throw badRequest("Wrong workspace");
  const editing = !!input.referenceFileId;
  const model = chooseModel(input.ai, input.model, editing);
  await assertRoomForImage(input.workspaceId);

  let references: string[] | undefined;
  if (editing) {
    if (!input.user) throw badRequest("Editing an image needs the person asking");
    references = [await referenceFor(input.user, input.workspaceId, input.referenceFileId!)];
  }

  const result = await generateImage({
    model,
    prompt,
    aspectRatio: input.aspectRatio ?? undefined,
    references,
    zeroRetention: input.ai.settings.privacy.zeroRetention,
    signal: input.signal,
  });
  bill({ ai: input.ai, kind: "image", userId: input.userId }, model, result.usage);

  const image = result.images[0];
  if (!image || !image.mediaType.startsWith("image/") || image.mediaType.includes("svg"))
    throw new AppError("upstream_failed", "The model didn’t return a picture. Try rewording it.");
  const name = imageFileName(prompt, image.mediaType);
  const bytes = image.bytes;
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  const fileId = await uploadDirect({
    name,
    mime: image.mediaType,
    bytes: buffer,
    sha256: await sha256(bytes),
    userId: input.userId,
    workspaceId: input.workspaceId,
  });
  return { fileId, url: `/api/files/${fileId}`, name, mime: image.mediaType, model };
}
