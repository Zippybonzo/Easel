"use client";

import { prefersReducedMotion } from "@/lib/motion";
import { useEffect } from "react";

/**
 * Fades sections in as they scroll into view and pauses the looping vignettes while they are
 * off screen. Anything already on screen when this runs is shown at once, so nothing that has
 * painted ever hides again; without JS everything simply stays visible.
 */
export function LandingMotion({ rootId }: { rootId: string }) {
  useEffect(() => {
    const root = document.getElementById(rootId);
    if (!root || typeof IntersectionObserver === "undefined") return;

    const live = new IntersectionObserver(
      (entries) => {
        for (const e of entries) e.target.toggleAttribute("data-offscreen", !e.isIntersecting);
      },
      { rootMargin: "80px 0px" },
    );
    for (const el of root.querySelectorAll("[data-live]")) live.observe(el);

    if (prefersReducedMotion()) return () => live.disconnect();

    const reveal = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          e.target.setAttribute("data-shown", "");
          reveal.unobserve(e.target);
        }
      },
      { rootMargin: "0px 0px -12% 0px" },
    );
    const fold = window.innerHeight * 0.92;
    for (const el of root.querySelectorAll("[data-reveal]")) {
      if (el.getBoundingClientRect().top < fold) el.setAttribute("data-shown", "");
      else reveal.observe(el);
    }
    root.setAttribute("data-armed", "");

    return () => {
      live.disconnect();
      reveal.disconnect();
    };
  }, [rootId]);

  return null;
}
