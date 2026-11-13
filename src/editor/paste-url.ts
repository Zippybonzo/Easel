import { httpUrl } from "@/lib/urls";
import { internalPageId } from "./embed-url";

/**
 * The page a pasted link should become a mention of straight away: a plain link to one of the
 * workspace's own pages (`/<id>` or `/w/<slug>/<id>`). A database view (`/v/<view>`, `?v=`), a
 * block (`#block-…`) or anything else with a query or a hash says more than a mention can
 * hold, so those keep the URL and the paste menu offers the rest.
 */
export function pageToMention(raw: string, origin: string): string | null {
  const id = internalPageId(raw, origin);
  const href = id ? httpUrl(raw) : null;
  if (!id || !href) return null;
  const url = new URL(href);
  if (url.search || url.hash) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  return parts.length === (parts[0] === "w" ? 3 : 1) ? id : null;
}

const IMAGE_PATH = /\.(?:png|jpe?g|gif|webp|avif)$/i;

/** A link straight to an image file the page can show (https, as the content policy allows). */
export function isImageUrl(raw: string, origin?: string): boolean {
  const href = httpUrl(raw);
  if (!href) return false;
  const url = new URL(href);
  if (url.protocol !== "https:" && url.origin !== origin) return false;
  return IMAGE_PATH.test(url.pathname);
}
