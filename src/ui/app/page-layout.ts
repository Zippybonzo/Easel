import type { CSSProperties } from "react";

export const PAGE_COLUMN_CLASS = "mx-auto px-[var(--editor-gutter)]";

export const PAGE_ICON_BOX_CLASS = "-ml-1.5 flex h-[86px] w-[86px] items-center justify-center";

export const PAGE_ICON_SIZE = 78;

export const PAGE_TITLE_CLASS =
  "mt-1 w-full text-[length:var(--title-size)] font-bold leading-[1.2] tracking-[-0.01em]";

export function pageColumnStyle(wide: boolean): CSSProperties {
  return { maxWidth: wide ? "none" : "calc(var(--editor-width) + var(--editor-gutter) * 2)" };
}

export function pageHeaderPadding(hasCover: boolean, hasIcon: boolean): string {
  if (hasCover) return hasIcon ? "" : "pt-8";
  return hasIcon ? "pt-[72px]" : "pt-[88px]";
}
