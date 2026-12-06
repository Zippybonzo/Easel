"use client";

import { type RefObject, useEffect } from "react";

/**
 * Marks a horizontal scroller with `data-more-start` / `data-more-end` while content is
 * hidden past either edge, so `.easel-edge-fade` can fade that edge instead of cutting a
 * column in half.
 */
export function useScrollEdges(ref: RefObject<HTMLElement | null>, deps: unknown[] = []) {
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const max = node.scrollWidth - node.clientWidth;
      node.toggleAttribute("data-more-start", node.scrollLeft > 1);
      node.toggleAttribute("data-more-end", max - node.scrollLeft > 1);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    node.addEventListener("scroll", schedule, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(node);
    for (const child of node.children) observer.observe(child);
    return () => {
      cancelAnimationFrame(frame);
      node.removeEventListener("scroll", schedule);
      observer.disconnect();
    };
  }, deps);
}
