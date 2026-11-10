"use client";

// Page bodies load their editor or database surface as separate chunks, only once a page has
// rendered. Requesting them earlier (when the shell is idle, or the pointer reaches a link)
// overlaps that download with the page's own data fetch. Module promises are memoised by the
// bundler, so calling these repeatedly, or racing the real `dynamic()` import, costs nothing.

let editor: Promise<unknown> | null = null;
let surface: Promise<unknown> | null = null;

export function warmEditor(): void {
  editor ??= import("@/editor/editor").catch(() => {
    editor = null;
  });
}

export function warmDatabase(): void {
  surface ??= import("@/database/database-surface").catch(() => {
    surface = null;
  });
}

export function warmPageBody(kind?: "page" | "database" | "base" | null): void {
  if (kind === "database") warmDatabase();
  else if (kind === "page") warmEditor();
}
