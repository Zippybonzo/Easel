"use client";

import { prefersReducedMotion } from "@/lib/motion";
import { useEffect } from "react";

/** How many steps of stagger a batch gets at most, so a tall batch never keeps anyone waiting. */
const MAX_STAGGER = 5;

/**
 * Winds a drawing's looping stories back to their first frame. They are held still until the
 * drawing arrives (marketing.css), but may have run for a moment before this script did.
 */
function rewind(el: Element) {
  for (const a of el.getAnimations?.({ subtree: true }) ?? []) {
    if (a.timeline === document.timeline && "animationName" in a) a.currentTime = 0;
  }
}

/**
 * The landing page's scroll behaviour, all from observers (no per-frame JS):
 *
 *   - the nav takes its hairline once the page has scrolled off the top;
 *   - sections fade up as they arrive, once. Whatever arrives together is staggered in reading
 *     order (a row's copy, then its drawing; a row of tiles left to right), while on a phone,
 *     where things arrive one at a time, nothing waits;
 *   - a drawing's loop starts when it arrives, so its little story begins at the beginning, and
 *     every drawing pauses while it is off screen.
 *
 * Anything already on screen (or scrolled past) when this runs is shown at once, so nothing that
 * has painted ever hides again; without JS everything simply stays visible.
 */
export function LandingMotion({ rootId }: { rootId: string }) {
  useEffect(() => {
    const root = document.getElementById(rootId);
    if (!root || typeof IntersectionObserver === "undefined") return;
    const observers: IntersectionObserver[] = [];

    const nav = root.querySelector(".mk-nav");
    const top = root.querySelector("[data-mk-top]");
    if (nav && top) {
      const scrolled = new IntersectionObserver(([entry]) => {
        if (entry) nav.toggleAttribute("data-scrolled", !entry.isIntersecting);
      });
      scrolled.observe(top);
      observers.push(scrolled);
    }

    const live = new IntersectionObserver(
      (entries) => {
        for (const e of entries) e.target.toggleAttribute("data-offscreen", !e.isIntersecting);
      },
      { rootMargin: "80px 0px" },
    );
    for (const el of root.querySelectorAll("[data-live]")) live.observe(el);
    observers.push(live);

    if (!prefersReducedMotion()) {
      const pending = new Set<Element>();
      const fold = window.innerHeight * 0.92;
      for (const el of root.querySelectorAll("[data-reveal]")) {
        if (el.getBoundingClientRect().top < fold) el.setAttribute("data-shown", "");
        else pending.add(el);
      }

      const reveal = new IntersectionObserver(
        (entries) => {
          const batch = new Set<Element>();
          for (const e of entries) {
            if (!pending.has(e.target)) continue;
            // Arrived, or already above the viewport (a jump down the page): show it either way.
            if (!e.isIntersecting && e.boundingClientRect.top > 0) continue;
            batch.add(e.target);
            // Its neighbours in the same section that are on screen too come along with it, so a
            // row's copy and drawing arrive as one even though the taller drawing crosses first.
            const section = e.target.closest("section");
            if (!section) continue;
            for (const el of section.querySelectorAll("[data-reveal]")) {
              if (pending.has(el) && el.getBoundingClientRect().top < window.innerHeight) {
                batch.add(el);
              }
            }
          }
          // Measured before anything is written, so the batch costs one layout, not one each.
          const ordered = [...batch]
            .sort((a, b) =>
              a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
            )
            .map((el) => ({ el, passed: el.getBoundingClientRect().bottom <= 0 }));
          let step = 0;
          for (const { el, passed } of ordered) {
            pending.delete(el);
            reveal.unobserve(el);
            rewind(el);
            // Whatever was jumped past shows at once and takes no turn from what is on screen.
            const turn = passed ? 0 : Math.min(step++, MAX_STAGGER);
            (el as HTMLElement).style.setProperty("--i", String(turn));
            el.setAttribute("data-shown", "");
          }
        },
        { rootMargin: "0px 0px -10% 0px" },
      );
      for (const el of pending) reveal.observe(el);
      observers.push(reveal);
      root.setAttribute("data-armed", "");
    }

    return () => {
      for (const o of observers) o.disconnect();
    };
  }, [rootId]);

  return null;
}
