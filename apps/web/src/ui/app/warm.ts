"use client";

import { desktop } from "@/lib/desktop";

// Page bodies load their editor, database surface or base screen as separate chunks, only once
// a page has rendered. Requesting them earlier (when the pointer or focus reaches a link, or a
// navigation starts) overlaps that download with the page's own data fetch. Module promises are
// memoised by the bundler, so calling these repeatedly, or racing the real `dynamic()` import,
// costs nothing.

let editor: Promise<unknown> | null = null;
let surface: Promise<unknown> | null = null;
let base: Promise<unknown> | null = null;
let rowPage: Promise<unknown> | null = null;

/**
 * Easel Desktop's shared sidebar opens nothing itself (its links show in the tab), so anything
 * it loaded ahead for a page would only cost memory, and requests, in a view that never draws it.
 */
export const inDesktopSidebar = () => desktop()?.role === "sidebar";

export function warmEditor(): void {
  if (inDesktopSidebar()) return;
  editor ??= import("@/editor/editor").catch(() => {
    editor = null;
  });
}

export function warmDatabase(): void {
  if (inDesktopSidebar()) return;
  surface ??= import("@/database/database-surface").catch(() => {
    surface = null;
  });
}

/** A page in a database draws its properties from this chunk before its body can show. */
export function warmRowPage(): void {
  if (inDesktopSidebar()) return;
  rowPage ??= import("@/database/ui/row-properties").catch(() => {
    rowPage = null;
  });
}

function warmBase(): void {
  if (inDesktopSidebar()) return;
  base ??= import("@/bases/ui/base-screen").catch(() => {
    base = null;
  });
}

export function warmPageBody(kind?: "page" | "database" | "base" | null): void {
  if (kind === "database") warmDatabase();
  else if (kind === "page") warmEditor();
  else if (kind === "base") warmBase();
}
