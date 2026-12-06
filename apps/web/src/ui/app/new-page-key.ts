import { isMac } from "@/lib/keyboard";

/**
 * New page: ⌘⇧N on a Mac. Chrome and Edge keep Ctrl+Shift+N for a private window and never
 * pass it to a page, so Windows and Linux use Alt+Shift+N (Ctrl+Shift+N still works where a
 * browser lets it through).
 */
export const NEW_PAGE_COMBO = isMac ? "mod+shift+n" : "alt+shift+n";
export const NEW_PAGE_KEYS: string[] = isMac ? ["Mod", "Shift", "N"] : ["Alt", "Shift", "N"];

type KeyLike = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

export function isNewPageKey(e: KeyLike, mac: boolean): boolean {
  if (!e.shiftKey) return false;
  if (mac) return e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === "n";
  if (e.metaKey) return false;
  if (e.ctrlKey && !e.altKey) return e.key.toLowerCase() === "n";
  // Matched on the physical key: Alt+Shift can change what the letter reads as.
  return e.altKey && !e.ctrlKey && e.code === "KeyN";
}
