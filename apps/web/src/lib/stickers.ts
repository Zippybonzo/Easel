import { apiPost } from "./fetcher";
import { uploadFile } from "./upload";

/**
 * Adding one of the workspace's stickers from the browser, shared by Settings and the chat
 * picker. The server checks the name and the file again; these keep what people type close to
 * what it accepts.
 */

export type Sticker = {
  id: string;
  name: string;
  fileId: string;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
};

export const STICKER_NAME = /^[\p{L}\p{N} _'!?&-]{2,32}$/u;
export const STICKER_MAX_BYTES = 2 * 1024 * 1024;
export const STICKER_ACCEPT = "image/png,image/gif,image/jpeg,image/webp";

/** A name from a file's: `happy-dance.gif` → `happy dance`. */
export const suggestStickerName = (fileName: string): string =>
  fileName
    .replace(/\.[^.]+$/, "")
    .replace(/[_.-]+/g, " ")
    .replace(/[^\p{L}\p{N} '!?&]/gu, "")
    .trim()
    .slice(0, 32);

/** Why a file can't be a sticker, or null if it can. */
export function stickerFileProblem(file: File): string | null {
  if (!STICKER_ACCEPT.split(",").includes(file.type))
    return "Stickers must be a PNG, GIF, JPG or WebP image";
  if (file.size > STICKER_MAX_BYTES) return "Stickers can be up to 2 MB";
  return null;
}

export async function addSticker(file: File, name: string): Promise<Sticker> {
  const fileId = await uploadFile(file);
  const res = await apiPost<{ sticker: Sticker }>("/api/workspace/stickers", { name, fileId });
  window.dispatchEvent(new Event("easel:stickers-changed"));
  return res.sticker;
}
