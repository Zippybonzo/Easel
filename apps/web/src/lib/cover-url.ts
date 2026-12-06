import { fileSrc } from "./upload";

type CoverLike = { type?: string; fileId?: string; url?: string } | null | undefined;

/**
 * The image a page cover paints, or null for gradients and no cover. Page chrome and the
 * server routes that preload the image must agree on this URL byte for byte, otherwise the
 * preloaded response is not reused and the cover is fetched twice.
 */
export function coverImageUrl(cover: CoverLike): string | null {
  if (!cover) return null;
  if (cover.type === "file" && cover.fileId) return fileSrc(cover.fileId, "large");
  if (cover.type === "external" && cover.url) return cover.url;
  return null;
}
