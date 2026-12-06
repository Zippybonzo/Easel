import { apiPost } from "./fetcher";
import { uploadFile } from "./upload";

/**
 * Adding one of the workspace's own emoji from the browser, shared by Settings and the chat
 * emoji picker. The server checks the name again (`normaliseEmojiName`); these keep what people
 * type close to what it will accept.
 */

export type CustomEmoji = {
  id: string;
  name: string;
  fileId: string;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
};

export const EMOJI_NAME = /^[a-z0-9_-]{2,32}$/;
export const EMOJI_MAX_BYTES = 1024 * 1024;
export const EMOJI_ACCEPT = "image/png,image/gif,image/jpeg,image/webp";

/** A name from a file's: `Party Parrot.gif` → `party_parrot`. */
export const suggestEmojiName = (fileName: string): string =>
  fileName
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[\s.]+/g, "_")
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 32);

/** As someone types: lower case, and anything else becomes `_`. */
export const typedEmojiName = (value: string): string =>
  value
    .toLowerCase()
    .replace(/^:+|:+$/g, "")
    .replace(/[^a-z0-9_-]/g, "_")
    .slice(0, 32);

/** Why a file can't be an emoji, or null if it can. */
export function emojiFileProblem(file: File): string | null {
  if (!file.type.startsWith("image/")) return "Choose an image file";
  if (file.size > EMOJI_MAX_BYTES) return "Emoji images can be up to 1 MB";
  return null;
}

/** Uploads the picture, adds the emoji, and tells every open picker to fetch the list again. */
export async function addCustomEmoji(file: File, name: string): Promise<CustomEmoji> {
  const fileId = await uploadFile(file);
  const res = await apiPost<{ emoji: CustomEmoji }>("/api/workspace/emoji", { name, fileId });
  window.dispatchEvent(new Event("easel:custom-emoji-changed"));
  return res.emoji;
}
