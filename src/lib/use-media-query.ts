"use client";

import { useEffect, useLayoutEffect, useState } from "react";

// Layout effects settle before the browser paints; the server has neither.
const useSettle = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Matches the `md` breakpoint used across the app: below this we render the mobile layout. */
export const MOBILE_QUERY = "(max-width: 767px)";
export const TABLET_QUERY = "(max-width: 1023px)";
export const COARSE_POINTER_QUERY = "(pointer: coarse)";

/**
 * Subscribes to a media query. Returns `false` on the server and for the first
 * client paint so markup stays stable through hydration, then settles in a
 * layout effect on the real value.
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);

  useSettle(() => {
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);

  return matches;
}

/** True on phone-sized viewports. */
export const useIsMobile = () => useMediaQuery(MOBILE_QUERY);

/** True on phone and tablet viewports — used where a sidebar would crowd the content. */
export const useIsCompact = () => useMediaQuery(TABLET_QUERY);

/** True for touch-first devices, where hover affordances never fire. */
export const useIsTouch = () => useMediaQuery(COARSE_POINTER_QUERY);
