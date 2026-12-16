import { desktop } from "@/lib/desktop";
import { useEffect } from "react";

const PREFIX = /^\((?:\d+\+?)\)\s+/;
const LINK_ATTR = "data-easel-badge";

/** "(3) Page · Easel" for a count, the plain title for none. Never stacks prefixes. */
export function badgedTitle(title: string, count: number): string {
  const base = title.replace(PREFIX, "");
  if (count <= 0) return base;
  return `(${count > 99 ? "99+" : count}) ${base}`;
}

/** The icon the browser draws on the tab: the logo, with a red dot while something is unread. */
function drawIcon(logo: HTMLImageElement): string | null {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(logo, 0, 0, size, size);
  const r = 13;
  const x = size - r - 1;
  const y = r + 1;
  ctx.beginPath();
  ctx.arc(x, y, r + 3, 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = "#ef4444";
  ctx.fill();
  try {
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

let logoPromise: Promise<HTMLImageElement> | null = null;
function loadLogo(): Promise<HTMLImageElement> {
  logoPromise ??= new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => {
      logoPromise = null;
      reject(new Error("logo"));
    };
    img.src = "/logo.svg";
  });
  return logoPromise;
}

/**
 * Unread count on the browser tab: a "(N) " title prefix and a red dot on the favicon. The title
 * is owned by Next's metadata, so a MutationObserver re-applies the prefix whenever a navigation
 * rewrites it. Easel Desktop draws its own badge on the dock, so it is left alone.
 */
export function useTabBadge(count: number) {
  useEffect(() => {
    if (typeof window === "undefined" || desktop()) return;
    const n = Math.max(0, Math.floor(count));

    const apply = () => {
      const next = badgedTitle(document.title, n);
      if (next !== document.title) document.title = next;
    };
    apply();
    const titleEl = document.querySelector("title");
    const observer = new MutationObserver(apply);
    if (titleEl) observer.observe(titleEl, { childList: true, characterData: true, subtree: true });
    // Next swaps the <title> element itself on some navigations.
    const headObserver = new MutationObserver(() => {
      const current = document.querySelector("title");
      if (current && current !== titleEl) {
        observer.disconnect();
        observer.observe(current, { childList: true, characterData: true, subtree: true });
        apply();
      }
    });
    headObserver.observe(document.head, { childList: true });

    let cancelled = false;
    let dataUrl: string | null = null;
    const icons = () =>
      Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]'));
    // Next/React own the icon <link>s in <head>: removing one behind React's back makes the
    // next navigation's unmount throw ("removeChild of null") and freezes the whole app. So
    // theirs are only repointed (href swapped in place, put back afterwards); a link of our
    // own is added only when the page has none.
    const originals = new Map<HTMLLinkElement, { href: string; type: string }>();
    const mine = () => document.head.querySelector<HTMLLinkElement>(`link[${LINK_ATTR}]`);
    const install = () => {
      if (!dataUrl) return;
      const theirs = icons().filter((l) => !l.hasAttribute(LINK_ATTR));
      for (const l of theirs) {
        if (!originals.has(l))
          originals.set(l, { href: l.getAttribute("href") ?? "", type: l.type });
        if (l.href !== dataUrl) l.href = dataUrl;
        if (l.type !== "image/png") l.type = "image/png";
      }
      if (theirs.length) {
        mine()?.remove();
        return;
      }
      let link = mine();
      if (!link) {
        link = document.createElement("link");
        link.rel = "icon";
        link.type = "image/png";
        link.setAttribute(LINK_ATTR, "");
        document.head.appendChild(link);
      }
      if (link.href !== dataUrl) link.href = dataUrl;
    };
    const restore = () => {
      mine()?.remove();
      for (const [l, o] of originals) {
        if (!l.isConnected) continue;
        l.setAttribute("href", o.href);
        if (o.type) l.type = o.type;
        else l.removeAttribute("type");
      }
      originals.clear();
    };

    if (n > 0) {
      loadLogo()
        .then((img) => {
          if (cancelled) return;
          dataUrl = drawIcon(img);
          install();
        })
        .catch(() => {});
    }
    // A navigation can put Next's own icon link back, or rewrite its href; keep the badge on.
    const iconObserver = new MutationObserver(() => {
      if (n > 0 && dataUrl) install();
    });
    iconObserver.observe(document.head, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["href"],
    });

    return () => {
      cancelled = true;
      observer.disconnect();
      headObserver.disconnect();
      iconObserver.disconnect();
      restore();
      // Drop the prefix; the next count (if any) re-applies it from its own effect.
      document.title = badgedTitle(document.title, 0);
    };
  }, [count]);
}
