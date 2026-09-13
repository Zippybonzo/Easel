"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect } from "react";

const EXTERNAL_PREFIXES = ["/api/", "/auth/", "/_next/"];

export function isInternalHref(href: string): boolean {
  if (typeof window === "undefined") return false;
  let url: URL;
  try {
    url = new URL(href, window.location.href);
  } catch {
    return false;
  }
  if (url.origin !== window.location.origin) return false;
  return !EXTERNAL_PREFIXES.some((prefix) => url.pathname.startsWith(prefix));
}

export function useInternalNavigation() {
  const router = useRouter();
  return useCallback(
    (href: string) => {
      const url = new URL(href, window.location.href);
      router.push(`${url.pathname}${url.search}${url.hash}`);
    },
    [router],
  );
}

export function useInternalLinkRouting() {
  const router = useRouter();

  useEffect(() => {
    const wantsNewTab = (e: MouseEvent) =>
      e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0;

    const handler = (e: MouseEvent) => {
      if (e.defaultPrevented || wantsNewTab(e)) return;
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.hasAttribute("download")) return;
      if (anchor.target && anchor.target !== "" && anchor.target !== "_self") return;
      if (anchor.dataset.externalNav === "true") return;
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#")) return;
      if (!isInternalHref(anchor.href)) return;
      e.preventDefault();
      const url = new URL(anchor.href);
      router.push(`${url.pathname}${url.search}${url.hash}`);
    };

    document.addEventListener("click", handler);
    return () => document.removeEventListener("click", handler);
  }, [router]);

  useEffect(() => {
    const original = window.open;
    window.open = ((url?: string | URL, targetName?: string, features?: string) => {
      const href = typeof url === "string" ? url : url?.toString();
      if (href && !features && isInternalHref(href)) {
        const resolved = new URL(href, window.location.href);
        router.push(`${resolved.pathname}${resolved.search}${resolved.hash}`);
        return null;
      }
      return original.call(window, url as string, targetName, features);
    }) as typeof window.open;
    return () => {
      window.open = original;
    };
  }, [router]);
}
