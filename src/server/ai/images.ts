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
import { type GeneratedImage, type ImageError, generateImage } from "./openrouter";

/**
 * Image generation for pages: one call to the provider, the picture stored through the normal
 * file pipeline (quota, R2 key, `files` row, thumbnail variants), and a file id an image block
 * can show. Used by the editor's "AI image" and "Edit with AI", and by agents as a tool.
 */

export const ASPECT_RATIOS = ["1:1", "16:9", "4:3", "3:2", "3:4", "2:3", "9:16"] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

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
  /** The model that made it, and its name. */
  model: string;
  modelName: string;
  /** Set when the model asked for couldn't make it and another one did. */
  fellBackFrom?: { id: string; name: string };
};

/** Progress worth telling someone who is waiting: another try, another model. */
export type ImageProgress = { message: string };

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
  models.filter((m) => m.imageOut && (m.imageReferences ?? m.vision));

function chooseModel(ai: ResolvedAi, wanted: string | null | undefined, editing: boolean) {
  const offered = ai.models.image;
  const zeroRetention = ai.settings.privacy.zeroRetention;
  let requested = wanted;
  if (requested && !offered.some((m) => m.id === requested)) {
    // With zero retention on, a granted model that can't keep it is left out of the list; one a
    // block or a browser remembered falls back to the default rather than failing.
    const granted = ai.grant.models.some((m) => m.id === requested && m.imageOut);
    if (!(zeroRetention && granted))
      throw badRequest("That image model isn’t offered in this workspace");
    requested = null;
  }
  if (zeroRetention && !offered.length && ai.grant.models.some((m) => m.imageOut))
    throw new AppError(
      "ai_unavailable",
      "None of this workspace’s image models can make pictures with zero data retention on. An admin can add one that can, or turn zero retention off in Settings → AI → Privacy.",
    );
  if (!editing) return modelFor(ai, "image", requested);
  const editors = editingModels(offered);
  const pick = editors.find((m) => m.id === requested) ?? editors[0];
  if (!pick) throw badRequest("None of this workspace’s image models can edit pictures");
  return pick.id;
}

const ratioValue = (ratio: string): number => {
  const [w, h] = ratio.split(":").map(Number);
  return w && h ? w / h : 1;
};

/**
 * The shape to ask a model for: the one wanted when it takes it, else the nearest one it does,
 * and none at all for a model that takes no shape. Unknown support sends what was wanted.
 */
export function fitAspectRatio(
  wanted: string | null | undefined,
  supported: string[] | undefined,
): string | undefined {
  if (!wanted) return undefined;
  if (!supported) return wanted;
  if (!supported.length) return undefined;
  if (supported.includes(wanted)) return wanted;
  const target = Math.log(ratioValue(wanted));
  return [...supported].sort(
    (a, b) =>
      Math.abs(Math.log(ratioValue(a)) - target) - Math.abs(Math.log(ratioValue(b)) - target),
  )[0];
}

/** Provider statuses that mean "busy or briefly broken": worth the same request again. */
const TRANSIENT = new Set([0, 408, 425, 429, 500, 502, 503, 504, 520, 522, 524, 529]);
/** Waits before each further try of the same model (tests set them to nothing). */
export const imageTiming = { retryDelaysMs: [1500, 4000] };
/** Models tried in all: the one asked for, then at most this many others. */
const MAX_MODELS = 2;

const providerStatus = (error: unknown): number | null => {
  const status = (error as { providerStatus?: unknown })?.providerStatus;
  return typeof status === "number" ? status : null;
};

const isAbort = (error: unknown) => (error as Error)?.name === "AbortError";

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });

/** A picture that can be stored and shown as one: a raster image, never SVG. */
const usable = (images: GeneratedImage[]) =>
  images.find((image) => image.mediaType.startsWith("image/") && !image.mediaType.includes("svg"));

const NO_PICTURE = "The model didn’t return a picture. Try rewording it, or try another model.";

/**
 * OpenRouter found nowhere to send the request. With zero retention on, that almost always means
 * no provider serves this model with Zero Data Retention; otherwise the model has left the image
 * router. Still a 404 to the caller, so another model gets its turn.
 */
const notServed = (zeroRetention: boolean): ImageError =>
  Object.assign(
    new AppError(
      "ai_unavailable",
      zeroRetention
        ? "This model can’t make pictures with zero data retention on. Try another model, or an admin can turn zero retention off in Settings → AI → Privacy."
        : "This model isn’t making pictures right now. Try another one.",
    ),
    { providerStatus: 404 },
  );

/**
 * Whether another model might do what this one couldn't: it was unavailable, broken, busy past
 * its retries, refused the shape of the request, or drew nothing. A refusal of the prompt
 * itself (403), the account (401, 402) and the budget are the same for every model.
 */
const worthAnotherModel = (error: unknown): boolean => {
  if (isAbort(error)) return false;
  const status = providerStatus(error);
  if (status === null) return (error as AppError)?.message === NO_PICTURE;
  return status === 400 || status === 404 || TRANSIENT.has(status);
};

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
  /** Told about another try or another model, for whoever is waiting. */
  onProgress?: (progress: ImageProgress) => void;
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

  const offered = input.ai.models.image;
  const nameOf = (id: string) => offered.find((m) => m.id === id)?.name ?? id;
  // The model asked for first; then, if it can't, the workspace's default and the rest, among
  // those that can do the same job (edit a picture, when that is the job).
  const pool = editing ? editingModels(offered) : offered;
  // With zero retention on, a model known to have a Zero Data Retention endpoint goes before one
  // whose support isn't known (models known to have none aren't offered at all).
  const zdrFirst = input.ai.settings.privacy.zeroRetention
    ? (list: AiModelRef[]) => [
        ...list.filter((m) => m.imageZdr === true),
        ...list.filter((m) => m.imageZdr !== true),
      ]
    : (list: AiModelRef[]) => list;
  const others = zdrFirst([
    ...pool.filter((m) => m.id === input.ai.models.defaultImage),
    ...pool.filter((m) => m.id !== input.ai.models.defaultImage),
  ])
    .map((m) => m.id)
    .filter((id) => id !== model);
  const candidates = [model, ...others].slice(0, MAX_MODELS);

  let made: { image: GeneratedImage; model: string } | null = null;
  let lastError: unknown = null;
  for (const [index, id] of candidates.entries()) {
    if (index > 0)
      input.onProgress?.({
        message: `${nameOf(candidates[index - 1]!)} couldn’t make it, so ${nameOf(id)} is trying.`,
      });
    try {
      const image = await attemptModel({
        ai: input.ai,
        userId: input.userId,
        model: id,
        ref: offered.find((m) => m.id === id),
        prompt,
        aspectRatio: input.aspectRatio ?? null,
        references,
        signal: input.signal,
        onProgress: input.onProgress,
      });
      made = { image, model: id };
      break;
    } catch (error) {
      lastError = error;
      if (!worthAnotherModel(error)) throw error;
    }
  }
  if (!made) throw lastError ?? new AppError("upstream_failed", NO_PICTURE);
  const image = made.image;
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
  return {
    fileId,
    url: `/api/files/${fileId}`,
    name,
    mime: image.mediaType,
    model: made.model,
    modelName: nameOf(made.model),
    ...(made.model !== model ? { fellBackFrom: { id: model, name: nameOf(model) } } : {}),
  };
}

/**
 * One model's go at a picture: again after a short wait when it is busy or briefly broken,
 * once more without a shape when it turns down the request, and once more when it answers
 * without a picture. Every answer is billed, picture or not, as the provider bills it.
 */
async function attemptModel(input: {
  ai: ResolvedAi;
  userId: string;
  model: string;
  ref: AiModelRef | undefined;
  prompt: string;
  aspectRatio: string | null;
  references: string[] | undefined;
  signal?: AbortSignal;
  onProgress?: (progress: ImageProgress) => void;
}): Promise<GeneratedImage> {
  let aspectRatio = fitAspectRatio(input.aspectRatio, input.ref?.imageRatios);
  let retries = 0;
  let emptyTries = 0;
  for (;;) {
    try {
      const result = await generateImage({
        model: input.model,
        prompt: input.prompt,
        aspectRatio,
        references: input.references,
        zeroRetention: input.ai.settings.privacy.zeroRetention,
        signal: input.signal,
      });
      bill({ ai: input.ai, kind: "image", userId: input.userId }, input.model, result.usage);
      const image = usable(result.images);
      if (image) return image;
      if (emptyTries++ >= 1) throw new AppError("upstream_failed", NO_PICTURE);
      input.onProgress?.({ message: "No picture came back that time, so it’s trying again." });
    } catch (error) {
      if (isAbort(error)) throw error;
      const status = providerStatus(error);
      if (status === 400 && aspectRatio) {
        // Turned down: most often the shape. The provider's own default shape beats nothing.
        aspectRatio = undefined;
        continue;
      }
      if (status === 404) throw notServed(input.ai.settings.privacy.zeroRetention);
      if (status !== null && TRANSIENT.has(status) && retries < imageTiming.retryDelaysMs.length) {
        input.onProgress?.({
          message:
            status === 429 ? "The model is busy, so it’s trying again." : "Trying that again.",
        });
        await wait(imageTiming.retryDelaysMs[retries++]!, input.signal);
        continue;
      }
      throw error;
    }
  }
}
