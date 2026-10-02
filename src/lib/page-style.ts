import { z } from "zod";
import { type NotionColor, notionColors } from "./colors";

export const PAGE_THEMES = ["default", "soft", "outline", "accent", "compact"] as const;
export type PageTheme = (typeof PAGE_THEMES)[number];

export const HEADING_FONTS = ["default", "sans", "serif", "mono"] as const;
export type HeadingFont = (typeof HEADING_FONTS)[number];

export const BLOCK_SPACINGS = ["compact", "default", "comfortable"] as const;
export type BlockSpacing = (typeof BLOCK_SPACINGS)[number];

export const TITLE_ALIGNS = ["left", "center"] as const;
export type TitleAlign = (typeof TITLE_ALIGNS)[number];

export type PageStyle = {
  theme: PageTheme;
  accent: NotionColor;
  headingFont: HeadingFont;
  spacing: BlockSpacing;
  titleAlign: TitleAlign;
};

export const DEFAULT_PAGE_STYLE: PageStyle = {
  theme: "default",
  accent: "default",
  headingFont: "default",
  spacing: "default",
  titleAlign: "left",
};

export const zPageStyle = z
  .object({
    theme: z.enum(PAGE_THEMES).default("default"),
    accent: z.enum(notionColors).default("default"),
    headingFont: z.enum(HEADING_FONTS).default("default"),
    spacing: z.enum(BLOCK_SPACINGS).default("default"),
    titleAlign: z.enum(TITLE_ALIGNS).default("left"),
  })
  .strict();

export const THEME_PRESETS: Record<
  PageTheme,
  { label: string; description: string; apply: (current: PageStyle) => Partial<PageStyle> }
> = {
  default: {
    label: "Default",
    description: "Clean blocks, nothing extra",
    apply: () => ({ spacing: "default" }),
  },
  soft: {
    label: "Soft",
    description: "Rounded, filled callouts and quotes",
    apply: () => ({}),
  },
  outline: {
    label: "Outline",
    description: "Bordered callouts, crisp rules",
    apply: () => ({}),
  },
  accent: {
    label: "Accent",
    description: "Headings and links in one color",
    apply: (current) => ({ accent: current.accent === "default" ? "blue" : current.accent }),
  },
  compact: {
    label: "Compact",
    description: "Tighter blocks for dense pages",
    apply: () => ({ spacing: "compact" }),
  },
};

/** Reads whatever is stored, falling back field by field so one bad value never resets the rest. */
export function resolvePageStyle(raw: unknown): PageStyle {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_PAGE_STYLE };
  const input = raw as Record<string, unknown>;
  const pick = <T extends string>(values: readonly T[], value: unknown, fallback: T): T =>
    values.includes(value as T) ? (value as T) : fallback;
  return {
    theme: pick(PAGE_THEMES, input.theme, DEFAULT_PAGE_STYLE.theme),
    accent: pick(notionColors, input.accent, DEFAULT_PAGE_STYLE.accent),
    headingFont: pick(HEADING_FONTS, input.headingFont, DEFAULT_PAGE_STYLE.headingFont),
    spacing: pick(BLOCK_SPACINGS, input.spacing, DEFAULT_PAGE_STYLE.spacing),
    titleAlign: pick(TITLE_ALIGNS, input.titleAlign, DEFAULT_PAGE_STYLE.titleAlign),
  };
}

export function applyThemePreset(current: PageStyle, theme: PageTheme): PageStyle {
  return { ...current, ...THEME_PRESETS[theme].apply(current), theme };
}

export const isDefaultPageStyle = (style: PageStyle): boolean =>
  (Object.keys(DEFAULT_PAGE_STYLE) as (keyof PageStyle)[]).every(
    (key) => style[key] === DEFAULT_PAGE_STYLE[key],
  );

/** Only the fields that differ from the defaults, or null when nothing does. */
export function compactPageStyle(style: PageStyle): Partial<PageStyle> | null {
  const out: Partial<PageStyle> = {};
  for (const key of Object.keys(DEFAULT_PAGE_STYLE) as (keyof PageStyle)[])
    if (style[key] !== DEFAULT_PAGE_STYLE[key]) (out as Record<string, string>)[key] = style[key];
  return Object.keys(out).length ? out : null;
}

export type PageStyleAttributes = {
  "data-page-theme": PageTheme;
  "data-page-accent": NotionColor;
  "data-heading-font": HeadingFont;
  "data-block-spacing": BlockSpacing;
  "data-title-align": TitleAlign;
};

export function pageStyleAttributes(style: PageStyle): PageStyleAttributes {
  return {
    "data-page-theme": style.theme,
    "data-page-accent": style.accent,
    "data-heading-font": style.headingFont,
    "data-block-spacing": style.spacing,
    "data-title-align": style.titleAlign,
  };
}

export const PAGE_STYLE_EVENT = "easel:page-style";
export type PageStyleEventDetail = { pageId: string; style: PageStyle };
