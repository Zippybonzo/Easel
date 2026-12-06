import { type ResolvedPageWidth, compactPageStyle, resolvePageStyle } from "@/lib/page-style-core";
import type { PageStyle } from "@/lib/page-style-core";
import { readStorage, writeStorage } from "@/lib/storage";
import type { CSSProperties } from "react";

export const PAGE_COLUMN_CLASS = "mx-auto px-[var(--editor-gutter)]";

export const PAGE_ICON_BOX_CLASS = "easel-page-icon-box flex items-center justify-center";

export const PAGE_ICON_SIZE = 78;

export const PAGE_TITLE_CLASS =
  "mt-1 w-full text-[length:var(--title-size)] font-bold leading-[1.2] tracking-[-0.01em]";

const WIDTHS: Record<ResolvedPageWidth, string> = {
  narrow: "calc(var(--page-narrow-width) + var(--editor-gutter) * 2)",
  default: "calc(var(--editor-width) + var(--editor-gutter) * 2)",
  wide: "calc(var(--page-wide-width) + var(--editor-gutter) * 2)",
  full: "none",
};

/** `wide` is the old full-width boolean; databases always pass true. */
export function pageColumnStyle(wide: boolean | ResolvedPageWidth): CSSProperties {
  const width = wide === true ? "full" : wide === false ? "default" : wide;
  return { maxWidth: WIDTHS[width] };
}

export function pageHeaderPadding(hasCover: boolean, hasIcon: boolean): string {
  if (hasCover) return hasIcon ? "" : "pt-8";
  return hasIcon ? "pt-[72px]" : "pt-[88px]";
}

/** Icon edge length per size; the box around it adds 8px so hover has room. */
export const ICON_PIXELS = { small: 52, medium: PAGE_ICON_SIZE, large: 112 } as const;

export type RememberedLayout = {
  style: Partial<PageStyle> | null;
  hasCover: boolean;
  cover?: unknown;
  hasDescription: boolean;
  fullWidth: boolean;
};

const LAYOUT_KEY = "easel-page-layouts";
const LAYOUT_LIMIT = 80;
let layouts: Record<string, RememberedLayout> | null = null;

function loadLayouts(): Record<string, RememberedLayout> {
  if (layouts) return layouts;
  try {
    const raw = JSON.parse(readStorage(LAYOUT_KEY) ?? "{}");
    layouts = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    layouts = {};
  }
  return layouts!;
}

/** Keeps the header shape of pages seen recently, so the loading skeleton can match it. */
export function rememberPageLayout(
  pageId: string,
  layout: {
    style: PageStyle;
    cover: unknown;
    hasDescription: boolean;
    fullWidth: boolean;
  },
) {
  if (typeof window === "undefined") return;
  const all = loadLayouts();
  const entry: RememberedLayout = {
    style: compactPageStyle(layout.style),
    hasCover: !!layout.cover,
    cover: layout.cover ?? undefined,
    hasDescription: layout.hasDescription,
    fullWidth: layout.fullWidth,
  };
  const plain = !entry.style && !entry.hasCover && !entry.hasDescription && !entry.fullWidth;
  if (plain && !(pageId in all)) return;
  if (JSON.stringify(all[pageId]) === JSON.stringify(entry)) return;
  delete all[pageId];
  if (!plain) all[pageId] = entry;
  const ids = Object.keys(all);
  for (const id of ids.slice(0, Math.max(0, ids.length - LAYOUT_LIMIT))) delete all[id];
  writeStorage(LAYOUT_KEY, JSON.stringify(all));
}

export function recallPageLayout(pageId: string | null | undefined) {
  if (!pageId || typeof window === "undefined") return null;
  const entry = loadLayouts()[pageId];
  if (!entry) return null;
  return {
    style: resolvePageStyle(entry.style),
    hasCover: !!entry.hasCover,
    cover: entry.cover ?? null,
    hasDescription: !!entry.hasDescription,
    fullWidth: !!entry.fullWidth,
  };
}

export const OPEN_PAGE_LAYOUT_EVENT = "easel:open-page-layout";

/** Opens the Customize page panel on the page being shown. */
export function openPageLayout(pageId: string) {
  window.dispatchEvent(new CustomEvent(OPEN_PAGE_LAYOUT_EVENT, { detail: { pageId } }));
}
