type ClickLike = {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
};

type AnchorLike = { href: string; target?: string | null; download?: boolean } | null | undefined;

/**
 * Whether a click on `anchor` started a client-side route change: a plain primary click that
 * the router already took over (`defaultPrevented`), on a same-origin link that leads somewhere
 * other than where the page already is. Hash-only changes and new-tab clicks do not count.
 */
export function startsSoftNavigation(event: ClickLike, anchor: AnchorLike, current: URL): boolean {
  if (!anchor || !event.defaultPrevented) return false;
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return false;
  if (anchor.download) return false;
  if (anchor.target && anchor.target !== "_self") return false;
  let next: URL;
  try {
    next = new URL(anchor.href, current);
  } catch {
    return false;
  }
  if (next.origin !== current.origin) return false;
  return next.pathname !== current.pathname || next.search !== current.search;
}
