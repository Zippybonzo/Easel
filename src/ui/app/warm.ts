"use client";

// Page bodies load their editor, database surface or base screen as separate chunks, only once
// a page has rendered. Requesting them earlier (when the pointer or focus reaches a link, or a
// navigation starts) overlaps that download with the page's own data fetch. Module promises are
// memoised by the bundler, so calling these repeatedly, or racing the real `dynamic()` import,
// costs nothing.

let editor: Promise<unknown> | null = null;
let surface: Promise<unknown> | null = null;
let base: Promise<unknown> | null = null;
let rowPage: Promise<unknown> | null = null;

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

/** A page in a database draws its properties from this chunk before its body can show. */
export function warmRowPage(): void {
  rowPage ??= import("@/database/ui/row-properties").catch(() => {
    rowPage = null;
  });
}

function warmBase(): void {
  base ??= import("@/bases/ui/base-screen").catch(() => {
    base = null;
  });
}

export function warmPageBody(kind?: "page" | "database" | "base" | null): void {
  if (kind === "database") warmDatabase();
  else if (kind === "page") warmEditor();
  else if (kind === "base") warmBase();
}
