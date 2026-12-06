import { viewLinkFromUrl } from "./view-tabs";

/** The view a full-page database URL names, as `/<db>/v/<view>` or `/<db>?v=<view>`. */
export function viewIdFromUrl(href: string, origin: string): string | null {
  return viewLinkFromUrl(href, origin)?.viewId ?? null;
}

export function viewIdFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  return viewIdFromUrl(window.location.href, window.location.origin);
}

/**
 * The same URL showing another view: the `/v/<view>` segment is swapped when the URL has one,
 * otherwise `?v=` is set. Other parameters (an open row's `?p=`) and the hash are kept.
 */
export function urlWithView(href: string, viewId: string): string {
  const url = new URL(href);
  const parts = url.pathname.split("/");
  const marker = parts.lastIndexOf("v");
  if (marker > 0 && marker === parts.length - 2) {
    parts[marker + 1] = viewId;
    url.pathname = parts.join("/");
    url.searchParams.delete("v");
  } else url.searchParams.set("v", viewId);
  return url.toString();
}
