"use client";

import { type RefObject, useEffect, useState } from "react";

/**
 * Easel Agent's launcher floats in the bottom-right corner, which is also where a composer keeps
 * its send button. Anything anchored to the bottom of the screen (a chat composer, a reply box)
 * marks itself with `useLauncherClearance`, and the launcher rises to sit just above whichever of
 * them is under it, following it as it grows (a reply bar, more lines) and coming back down when
 * it goes.
 */

const GAP = 12;
const BASE = 16;
const SIZE = 44;

const marked = new Set<HTMLElement>();
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};

/** Keep Easel Agent's launcher clear of this element while it is mounted. */
export function useLauncherClearance(ref: RefObject<HTMLElement | null>, active = true) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !active) return;
    marked.add(el);
    const observer = new ResizeObserver(notify);
    observer.observe(el);
    notify();
    return () => {
      observer.disconnect();
      marked.delete(el);
      notify();
    };
  }, [ref, active]);
}

/**
 * How high above the bottom edge the launcher should sit, in pixels, or null for its usual
 * corner. Measured against the column the launcher sits in (moved left by the panel's width while
 * it has stepped aside for one), so only what is really under it lifts it.
 */
export function useLauncherLift(
  launcher: RefObject<HTMLElement | null>,
  /** It has stepped aside for a panel (translated left by `--panel-width`). */
  beside = false,
): number | null {
  const [lift, setLift] = useState<number | null>(null);
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const el = launcher.current;
      const shift = beside
        ? Number.parseFloat(
            getComputedStyle(el ?? document.documentElement).getPropertyValue("--panel-width"),
          ) || 0
        : 0;
      const height = window.innerHeight;
      const right = (el ? el.offsetLeft + el.offsetWidth : window.innerWidth - BASE) - shift;
      const left = right - (el?.offsetWidth ?? SIZE);
      let next: number | null = null;
      for (const box of marked) {
        if (!box.isConnected) continue;
        const r = box.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const overlapsColumn = r.left < right + GAP && r.right > left - GAP;
        const reachesCorner = r.bottom > height - BASE - SIZE - GAP && r.top < height;
        if (overlapsColumn && reachesCorner)
          next = Math.max(next ?? 0, Math.round(height - r.top + GAP));
      }
      setLift((prev) => (prev === next ? prev : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    listeners.add(schedule);
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      listeners.delete(schedule);
      window.removeEventListener("resize", schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [launcher, beside]);
  return lift;
}
