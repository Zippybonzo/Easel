"use client";

import { useEffect, useState } from "react";

export type VisibleViewport = { top: number; height: number };

/**
 * The part of the window that is still visible while an on-screen keyboard is up, or null when
 * none is. Phones lay a full-screen sheet out against the whole window and slide the keyboard
 * over its foot, so a composer pinned to the bottom ends up underneath it; a sheet that sets its
 * `top` and `height` from this keeps its header and its field in view above the keys.
 */
export function useVisibleViewport(active: boolean): VisibleViewport | null {
  const [box, setBox] = useState<VisibleViewport | null>(null);

  useEffect(() => {
    const viewport = typeof window === "undefined" ? null : window.visualViewport;
    if (!active || !viewport) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // The layout viewport keeps its height when a keyboard opens; the visual one loses the
        // keyboard's. Pinch zoom shrinks it too, so only count a cut at the page's own scale.
        const covered = document.documentElement.clientHeight - viewport.height;
        const keyboard = viewport.scale < 1.01 && covered > 80;
        setBox((prev) => {
          if (!keyboard) return null;
          const next = { top: Math.round(viewport.offsetTop), height: Math.round(viewport.height) };
          return prev && prev.top === next.top && prev.height === next.height ? prev : next;
        });
      });
    };
    measure();
    viewport.addEventListener("resize", measure);
    viewport.addEventListener("scroll", measure);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", measure);
      viewport.removeEventListener("scroll", measure);
      setBox(null);
    };
  }, [active]);

  return box;
}
