import type { EaselDesktop } from "@easel/desktop-bridge";

/**
 * Easel Desktop's bridge, when this page is running inside the desktop app (its preload puts
 * `window.easelDesktop` there before any of Easel's code runs), else null. See
 * packages/desktop-bridge.
 */
export function desktop(): EaselDesktop | null {
  if (typeof window === "undefined") return null;
  return window.easelDesktop ?? null;
}
