import { workspacePath } from "./paths";

/**
 * Where opening the workspace should land, as a path, or null for Home (the default). Pure so
 * the rules are easy to test: the server supplies what it looked up.
 */
export function startPath(options: {
  slug: string;
  startPage: string;
  /** The page they last visited, when it's still there and they can open it. */
  lastPageId?: string | null;
  /** The chosen page, when it's still there and they can open it. */
  pageOk?: boolean;
}): string | null {
  const { slug, startPage } = options;
  if (startPage === "chat") return workspacePath(slug, "ai");
  if (["calendar", "inbox", "updates", "templates"].includes(startPage))
    return workspacePath(slug, startPage);
  if (startPage === "last") return options.lastPageId ? `/${options.lastPageId}` : null;
  if (startPage.startsWith("page:") && options.pageOk) return `/${startPage.slice(5)}`;
  return null;
}

/**
 * Whether a request is someone opening the app (a typed address, a bookmark, the installed app,
 * the redirect from "/") rather than moving around inside it. Moving around is client-side
 * navigation, which asks for data rather than a document, and a reload or a link opened from a
 * page carries that page as its referrer. Only the first should be sent to the start page, or
 * clicking Home would bounce you away from it.
 */
export function isFreshLoad(get: (name: string) => string | null, host: string | null): boolean {
  if (get("sec-fetch-dest") !== "document") return false;
  if (get("rsc") || get("next-router-prefetch")) return false;
  const referer = get("referer");
  if (!referer) return true;
  try {
    return new URL(referer).host !== host;
  } catch {
    return true;
  }
}
