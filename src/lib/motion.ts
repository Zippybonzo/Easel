"use client";

import { useEffect, useState } from "react";

/** --ease-out in src/ui/tokens.css, for motion driven from JS. */
const EASE_OUT = "cubic-bezier(0.2, 0, 0, 1)";

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * For scrollIntoView / scrollTo: "smooth", or "auto" under reduced motion. The global CSS rule
 * only covers CSS scrolling; a `behavior: "smooth"` passed from JS animates regardless.
 */
export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? "auto" : "smooth";
}

/**
 * Keeps something mounted for `exitMs` after `open` turns false so its exit
 * animation can play. Render with `data-state={state}` and let the CSS in
 * globals.css (`[data-state="closed"]`) do the animating.
 */
export function usePresence(open: boolean, exitMs: number) {
  const [mounted, setMounted] = useState(open);

  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    const timer = setTimeout(() => setMounted(false), exitMs);
    return () => clearTimeout(timer);
  }, [open, exitMs]);

  return { mounted: open || mounted, state: open ? ("open" as const) : ("closed" as const) };
}

/** dnd-kit's DragOverlay settles in 250ms by default; Easel's is quicker and respects reduced motion. */
export function dragDropAnimation() {
  return prefersReducedMotion() ? null : { duration: 160, easing: EASE_OUT };
}

/** True once `url` has loaded (or failed), so a placeholder can crossfade to it. */
export function useImageReady(url: string | null | undefined): boolean {
  const [ready, setReady] = useState(!url);

  useEffect(() => {
    if (!url) {
      setReady(true);
      return;
    }
    setReady(false);
    let cancelled = false;
    const done = () => {
      if (!cancelled) setReady(true);
    };
    const image = new Image();
    image.onload = done;
    image.onerror = done;
    image.src = url;
    if (image.complete) done();
    return () => {
      cancelled = true;
      image.onload = null;
      image.onerror = null;
    };
  }, [url]);

  return ready;
}

/**
 * Flags <html data-toggling> for a moment around a toggle click or shortcut so
 * the editor's toggle CSS animates that change and not the initial render.
 */
export function useToggleMotion() {
  useEffect(() => {
    const root = document.documentElement;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flag = () => {
      root.dataset.toggling = "";
      clearTimeout(timer);
      timer = setTimeout(() => root.removeAttribute("data-toggling"), 400);
    };
    const onClick = (e: MouseEvent) => {
      if ((e.target as Element | null)?.closest?.(".bn-toggle-button")) flag();
    };
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === "Enter" &&
        (e.metaKey || e.ctrlKey) &&
        (e.target as Element | null)?.closest?.(".bn-editor")
      )
        flag();
    };
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, []);
}
