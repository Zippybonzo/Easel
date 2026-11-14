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

export const HEADING_STYLES = ["auto", "plain", "underline", "mark", "color"] as const;
export type HeadingStyle = (typeof HEADING_STYLES)[number];

export const CALLOUT_STYLES = ["auto", "filled", "outline", "bar"] as const;
export type CalloutStyle = (typeof CALLOUT_STYLES)[number];

export const DIVIDER_STYLES = ["auto", "thin", "bold", "dashed", "dotted"] as const;
export type DividerStyle = (typeof DIVIDER_STYLES)[number];

export const LINK_STYLES = ["auto", "underline", "color", "quiet"] as const;
export type LinkStyle = (typeof LINK_STYLES)[number];

export const TEXT_SIZES = ["default", "large"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

export const LINE_HEIGHTS = ["tight", "default", "loose"] as const;
export type LineHeight = (typeof LINE_HEIGHTS)[number];

export const PAGE_HEADERS = ["classic", "centered", "compact", "banner", "minimal"] as const;
export type PageHeader = (typeof PAGE_HEADERS)[number];

export const COVER_HEIGHTS = ["short", "medium", "tall", "hero"] as const;
export type CoverHeight = (typeof COVER_HEIGHTS)[number];

export const ICON_SIZES = ["small", "medium", "large"] as const;
export type IconSize = (typeof ICON_SIZES)[number];

/** `auto` follows the title alignment. */
export const ICON_POSITIONS = ["auto", "left", "center", "inline"] as const;
export type IconPosition = (typeof ICON_POSITIONS)[number];

export const ICON_SHAPES = ["square", "rounded", "circle"] as const;
export type IconShape = (typeof ICON_SHAPES)[number];

export const TITLE_SIZES = ["small", "default", "large"] as const;
export type TitleSize = (typeof TITLE_SIZES)[number];

export const TITLE_WEIGHTS = ["bold", "semibold", "regular"] as const;
export type TitleWeight = (typeof TITLE_WEIGHTS)[number];

export const DESCRIPTION_POSITIONS = ["below", "above"] as const;
export type DescriptionPosition = (typeof DESCRIPTION_POSITIONS)[number];

/** Full width lives in the `full_width` column, which stays the source of truth for it. */
export const PAGE_WIDTHS = ["narrow", "default", "wide"] as const;
export type PageWidth = (typeof PAGE_WIDTHS)[number];
export type ResolvedPageWidth = PageWidth | "full";

export const CONTENT_ALIGNS = ["center", "left"] as const;
export type ContentAlign = (typeof CONTENT_ALIGNS)[number];

export const PAGE_MODULES = [
  "verification",
  "backlinks",
  "properties",
  "discussion",
  "toc",
  "content",
  "subpages",
  "byline",
] as const;
export type PageModule = (typeof PAGE_MODULES)[number];
export type PageModuleEntry = { id: PageModule; on: boolean };

export const TOC_MODES = ["rail", "inline"] as const;
export type TocMode = (typeof TOC_MODES)[number];

export const SUBPAGE_VIEWS = ["list", "grid"] as const;
export type SubpageView = (typeof SUBPAGE_VIEWS)[number];

export const PROPERTY_PLACEMENTS = ["top", "panel"] as const;
export type PropertyPlacement = (typeof PROPERTY_PLACEMENTS)[number];

export type PageStyle = {
  theme: PageTheme;
  accent: NotionColor;
  headingFont: HeadingFont;
  spacing: BlockSpacing;
  titleAlign: TitleAlign;
  background: NotionColor;
  headingStyle: HeadingStyle;
  calloutStyle: CalloutStyle;
  dividerStyle: DividerStyle;
  linkStyle: LinkStyle;
  textSize: TextSize;
  lineHeight: LineHeight;
  header: PageHeader;
  coverHeight: CoverHeight;
  coverFade: boolean;
  coverHidden: boolean;
  iconSize: IconSize;
  iconPosition: IconPosition;
  iconShape: IconShape;
  titleSize: TitleSize;
  titleWeight: TitleWeight;
  descriptionPosition: DescriptionPosition;
  descriptionHidden: boolean;
  width: PageWidth;
  contentAlign: ContentAlign;
  modules: PageModuleEntry[];
  tocMode: TocMode;
  /**
   * The person turned the table of contents off for this page. With the module off and this
   * unset, the floating contents shows by itself on pages long enough to want it (see
   * `wantsContents`); with it set, it never does.
   */
  tocAutoOff: boolean;
  subpagesView: SubpageView;
  propertiesPlacement: PropertyPlacement;
};

export const DEFAULT_MODULES: readonly PageModuleEntry[] = [
  { id: "verification", on: true },
  { id: "backlinks", on: true },
  { id: "properties", on: true },
  { id: "discussion", on: false },
  { id: "toc", on: false },
  { id: "content", on: true },
  { id: "subpages", on: false },
  { id: "byline", on: false },
];

export const DEFAULT_PAGE_STYLE: PageStyle = {
  theme: "default",
  accent: "default",
  headingFont: "default",
  spacing: "default",
  titleAlign: "left",
  background: "default",
  headingStyle: "auto",
  calloutStyle: "auto",
  dividerStyle: "auto",
  linkStyle: "auto",
  textSize: "default",
  lineHeight: "default",
  header: "classic",
  coverHeight: "medium",
  coverFade: false,
  coverHidden: false,
  iconSize: "medium",
  iconPosition: "auto",
  iconShape: "square",
  titleSize: "default",
  titleWeight: "bold",
  descriptionPosition: "below",
  descriptionHidden: false,
  width: "default",
  contentAlign: "center",
  modules: DEFAULT_MODULES.map((m) => ({ ...m })),
  tocMode: "rail",
  tocAutoOff: false,
  subpagesView: "list",
  propertiesPlacement: "top",
};

const ENUMS = {
  theme: PAGE_THEMES,
  accent: notionColors,
  headingFont: HEADING_FONTS,
  spacing: BLOCK_SPACINGS,
  titleAlign: TITLE_ALIGNS,
  background: notionColors,
  headingStyle: HEADING_STYLES,
  calloutStyle: CALLOUT_STYLES,
  dividerStyle: DIVIDER_STYLES,
  linkStyle: LINK_STYLES,
  textSize: TEXT_SIZES,
  lineHeight: LINE_HEIGHTS,
  header: PAGE_HEADERS,
  coverHeight: COVER_HEIGHTS,
  iconSize: ICON_SIZES,
  iconPosition: ICON_POSITIONS,
  iconShape: ICON_SHAPES,
  titleSize: TITLE_SIZES,
  titleWeight: TITLE_WEIGHTS,
  descriptionPosition: DESCRIPTION_POSITIONS,
  width: PAGE_WIDTHS,
  contentAlign: CONTENT_ALIGNS,
  tocMode: TOC_MODES,
  subpagesView: SUBPAGE_VIEWS,
  propertiesPlacement: PROPERTY_PLACEMENTS,
} as const;

type EnumKey = keyof typeof ENUMS;
const FLAGS = ["coverFade", "coverHidden", "descriptionHidden", "tocAutoOff"] as const;
type FlagKey = (typeof FLAGS)[number];

const STYLE_KEYS = Object.keys(DEFAULT_PAGE_STYLE) as (keyof PageStyle)[];

const zEnum = <T extends readonly [string, ...string[]]>(values: T, fallback: T[number]) =>
  z.enum(values).default(fallback as never);

const zModules = z
  .array(z.object({ id: z.enum(PAGE_MODULES), on: z.boolean() }).strict())
  .max(PAGE_MODULES.length)
  .refine((list) => new Set(list.map((m) => m.id)).size === list.length, "Duplicate module")
  .transform((list) => resolveModules(list))
  .default(DEFAULT_MODULES.map((m) => ({ ...m })));

const d = DEFAULT_PAGE_STYLE;

export const zPageStyle = z
  .object({
    theme: zEnum(PAGE_THEMES, d.theme),
    accent: zEnum(notionColors, d.accent),
    headingFont: zEnum(HEADING_FONTS, d.headingFont),
    spacing: zEnum(BLOCK_SPACINGS, d.spacing),
    titleAlign: zEnum(TITLE_ALIGNS, d.titleAlign),
    background: zEnum(notionColors, d.background),
    headingStyle: zEnum(HEADING_STYLES, d.headingStyle),
    calloutStyle: zEnum(CALLOUT_STYLES, d.calloutStyle),
    dividerStyle: zEnum(DIVIDER_STYLES, d.dividerStyle),
    linkStyle: zEnum(LINK_STYLES, d.linkStyle),
    textSize: zEnum(TEXT_SIZES, d.textSize),
    lineHeight: zEnum(LINE_HEIGHTS, d.lineHeight),
    header: zEnum(PAGE_HEADERS, d.header),
    coverHeight: zEnum(COVER_HEIGHTS, d.coverHeight),
    coverFade: z.boolean().default(false),
    coverHidden: z.boolean().default(false),
    iconSize: zEnum(ICON_SIZES, d.iconSize),
    iconPosition: zEnum(ICON_POSITIONS, d.iconPosition),
    iconShape: zEnum(ICON_SHAPES, d.iconShape),
    titleSize: zEnum(TITLE_SIZES, d.titleSize),
    titleWeight: zEnum(TITLE_WEIGHTS, d.titleWeight),
    descriptionPosition: zEnum(DESCRIPTION_POSITIONS, d.descriptionPosition),
    descriptionHidden: z.boolean().default(false),
    width: zEnum(PAGE_WIDTHS, d.width),
    contentAlign: zEnum(CONTENT_ALIGNS, d.contentAlign),
    modules: zModules,
    tocMode: zEnum(TOC_MODES, d.tocMode),
    tocAutoOff: z.boolean().default(false),
    subpagesView: zEnum(SUBPAGE_VIEWS, d.subpagesView),
    propertiesPlacement: zEnum(PROPERTY_PLACEMENTS, d.propertiesPlacement),
  })
  .strict();

/** Every known module exactly once, in the stored order, with new ones slotted in where they belong. */
export function resolveModules(raw: unknown): PageModuleEntry[] {
  const out: PageModuleEntry[] = [];
  const seen = new Set<PageModule>();
  if (Array.isArray(raw))
    for (const entry of raw) {
      if (!entry || typeof entry !== "object") continue;
      const { id, on } = entry as { id?: unknown; on?: unknown };
      if (!PAGE_MODULES.includes(id as PageModule) || seen.has(id as PageModule)) continue;
      seen.add(id as PageModule);
      out.push({ id: id as PageModule, on: id === "content" ? true : on !== false });
    }
  DEFAULT_MODULES.forEach((entry, index) => {
    if (seen.has(entry.id)) return;
    const before = DEFAULT_MODULES.slice(0, index)
      .map((m) => out.findIndex((o) => o.id === m.id))
      .filter((i) => i >= 0);
    const at = before.length ? Math.max(...before) + 1 : 0;
    out.splice(at, 0, { ...entry });
    seen.add(entry.id);
  });
  return out;
}

export const sameModules = (a: readonly PageModuleEntry[], b: readonly PageModuleEntry[]) =>
  a.length === b.length && a.every((m, i) => m.id === b[i]!.id && m.on === b[i]!.on);

export const moduleOn = (style: PageStyle, id: PageModule) =>
  style.modules.find((m) => m.id === id)?.on ?? false;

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

export const HEADER_PRESETS: Record<
  PageHeader,
  { label: string; description: string; apply: (current: PageStyle) => Partial<PageStyle> }
> = {
  classic: {
    label: "Classic",
    description: "Icon over the cover, title below",
    apply: () => ({ titleAlign: "left", iconPosition: "auto", titleSize: "default" }),
  },
  centered: {
    label: "Centered",
    description: "Icon, title and description centred",
    apply: () => ({ titleAlign: "center", iconPosition: "auto", titleSize: "default" }),
  },
  compact: {
    label: "Compact",
    description: "Small icon beside the title",
    apply: (current) => ({
      titleAlign: "left",
      iconPosition: "inline",
      titleSize: current.titleSize === "large" ? "default" : current.titleSize,
      coverHeight: current.coverHeight === "medium" ? "short" : current.coverHeight,
    }),
  },
  banner: {
    label: "Banner",
    description: "Title on a tall cover",
    apply: (current) => ({
      iconPosition: current.iconPosition === "inline" ? "auto" : current.iconPosition,
      coverHeight:
        current.coverHeight === "short" || current.coverHeight === "medium"
          ? "tall"
          : current.coverHeight,
      coverFade: false,
      coverHidden: false,
    }),
  },
  minimal: {
    label: "Minimal",
    description: "No icon row, smaller title",
    apply: (current) => ({
      titleAlign: "left",
      iconPosition: "auto",
      titleSize: "small",
      coverHeight: current.coverHeight === "medium" ? "short" : current.coverHeight,
    }),
  },
};

function pick<T extends string>(values: readonly T[], value: unknown, fallback: T): T {
  return values.includes(value as T) ? (value as T) : fallback;
}

/** Reads whatever is stored, falling back field by field so one bad value never resets the rest. */
export function resolvePageStyle(raw: unknown): PageStyle {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    return { ...DEFAULT_PAGE_STYLE, modules: resolveModules(null) };
  const input = raw as Record<string, unknown>;
  const out = { ...DEFAULT_PAGE_STYLE } as Record<string, unknown>;
  for (const key of Object.keys(ENUMS) as EnumKey[])
    out[key] = pick(ENUMS[key] as readonly string[], input[key], DEFAULT_PAGE_STYLE[key]);
  for (const key of FLAGS) out[key] = input[key] === true;
  out.modules = resolveModules(input.modules);
  return out as PageStyle;
}

export function applyThemePreset(current: PageStyle, theme: PageTheme): PageStyle {
  return { ...current, ...THEME_PRESETS[theme].apply(current), theme };
}

export function applyHeaderPreset(current: PageStyle, header: PageHeader): PageStyle {
  return { ...current, ...HEADER_PRESETS[header].apply(current), header };
}

/** Classic and Centered are the same header with a different alignment, so they follow it. */
export function setTitleAlign(current: PageStyle, titleAlign: TitleAlign): PageStyle {
  const header =
    current.header === "classic" && titleAlign === "center"
      ? "centered"
      : current.header === "centered" && titleAlign === "left"
        ? "classic"
        : current.header;
  return { ...current, titleAlign, header };
}

const sameValue = (key: keyof PageStyle, a: PageStyle, b: PageStyle) =>
  key === "modules" ? sameModules(a.modules, b.modules) : a[key] === b[key];

export const isDefaultPageStyle = (style: PageStyle): boolean =>
  STYLE_KEYS.every((key) => sameValue(key, style, DEFAULT_PAGE_STYLE));

/** Only the fields that differ from the defaults, or null when nothing does. */
export function compactPageStyle(style: PageStyle): Partial<PageStyle> | null {
  const out: Record<string, unknown> = {};
  for (const key of STYLE_KEYS)
    if (!sameValue(key, style, DEFAULT_PAGE_STYLE))
      out[key] = key === "modules" ? style.modules.map((m) => ({ ...m })) : style[key];
  return Object.keys(out).length ? (out as Partial<PageStyle>) : null;
}

/** The appearance half of a style, for "Reset appearance" and theme previews. */
export const APPEARANCE_KEYS = [
  "theme",
  "accent",
  "headingFont",
  "spacing",
  "background",
  "headingStyle",
  "calloutStyle",
  "dividerStyle",
  "linkStyle",
  "textSize",
  "lineHeight",
] as const satisfies readonly (keyof PageStyle)[];

export const LAYOUT_KEYS = (Object.keys(DEFAULT_PAGE_STYLE) as (keyof PageStyle)[]).filter(
  (key) => !(APPEARANCE_KEYS as readonly string[]).includes(key),
);

export function resetKeys(style: PageStyle, keys: readonly (keyof PageStyle)[]): PageStyle {
  const next = { ...style } as Record<string, unknown>;
  for (const key of keys)
    next[key] =
      key === "modules" ? DEFAULT_MODULES.map((m) => ({ ...m })) : DEFAULT_PAGE_STYLE[key];
  return next as PageStyle;
}

export const resolvedIconPosition = (style: PageStyle): Exclude<IconPosition, "auto"> =>
  style.iconPosition === "auto" ? style.titleAlign : style.iconPosition;

export function resolvePageWidth(style: PageStyle, fullWidth: boolean): ResolvedPageWidth {
  return fullWidth ? "full" : style.width;
}

export function pageTextSize(style: PageStyle, smallText: boolean): "small" | TextSize {
  return smallText ? "small" : style.textSize;
}

/** The header shapes the chrome actually draws, after falling back where a preset needs a cover. */
export function effectiveHeader(style: PageStyle, hasCover: boolean): PageHeader {
  return style.header === "banner" && !hasCover ? "classic" : style.header;
}

export type PageStyleAttributes = {
  "data-page-theme": PageTheme;
  "data-page-accent": NotionColor;
  "data-heading-font": HeadingFont;
  "data-block-spacing": BlockSpacing;
  "data-title-align": TitleAlign;
  "data-page-bg"?: NotionColor;
  "data-heading-style"?: HeadingStyle;
  "data-callout-style"?: CalloutStyle;
  "data-divider-style"?: DividerStyle;
  "data-link-style"?: LinkStyle;
  "data-text-size"?: TextSize;
  "data-line-height"?: LineHeight;
};

/** Block-level knobs. Attributes left at their default are omitted so the markup of an unstyled page is unchanged. */
export function pageStyleAttributes(style: PageStyle): PageStyleAttributes {
  const attrs: PageStyleAttributes = {
    "data-page-theme": style.theme,
    "data-page-accent": style.accent,
    "data-heading-font": style.headingFont,
    "data-block-spacing": style.spacing,
    "data-title-align": style.titleAlign,
  };
  if (style.background !== "default") attrs["data-page-bg"] = style.background;
  if (style.headingStyle !== "auto") attrs["data-heading-style"] = style.headingStyle;
  if (style.calloutStyle !== "auto") attrs["data-callout-style"] = style.calloutStyle;
  if (style.dividerStyle !== "auto") attrs["data-divider-style"] = style.dividerStyle;
  if (style.linkStyle !== "auto") attrs["data-link-style"] = style.linkStyle;
  if (style.textSize !== "default") attrs["data-text-size"] = style.textSize;
  if (style.lineHeight !== "default") attrs["data-line-height"] = style.lineHeight;
  return attrs;
}

export type PageLayoutAttributes = {
  "data-page-header": PageHeader;
  "data-cover-height": CoverHeight;
  "data-cover-fade": boolean;
  "data-icon-size": IconSize;
  "data-icon-position": Exclude<IconPosition, "auto">;
  "data-icon-shape": IconShape;
  "data-title-size": TitleSize;
  "data-title-weight": TitleWeight;
  "data-page-width": ResolvedPageWidth;
  "data-content-align": ContentAlign;
  "data-has-cover": boolean;
  "data-has-icon": boolean;
};

/** Header geometry, shared by the live page, the loading skeleton, history and published pages. */
export function pageLayoutAttributes(
  style: PageStyle,
  { hasCover, hasIcon, fullWidth }: { hasCover: boolean; hasIcon: boolean; fullWidth: boolean },
): PageLayoutAttributes {
  const header = effectiveHeader(style, hasCover);
  return {
    "data-page-header": header,
    "data-cover-height": style.coverHeight,
    "data-cover-fade": hasCover && style.coverFade && header !== "banner",
    "data-icon-size": style.iconSize,
    "data-icon-position": resolvedIconPosition(style),
    "data-icon-shape": style.iconShape,
    "data-title-size": style.titleSize,
    "data-title-weight": style.titleWeight,
    "data-page-width": resolvePageWidth(style, fullWidth),
    "data-content-align": style.contentAlign,
    "data-has-cover": hasCover,
    "data-has-icon": hasIcon && header !== "minimal",
  };
}

const COLOR_SWATCHES: Record<Exclude<NotionColor, "default">, [number, number, number]> = {
  gray: [120, 119, 116],
  brown: [159, 107, 83],
  orange: [217, 115, 13],
  yellow: [203, 145, 47],
  green: [68, 131, 97],
  blue: [51, 126, 169],
  purple: [144, 101, 176],
  pink: [193, 76, 138],
  red: [212, 76, 71],
};

/** The named colour nearest to an RGB sample, comparing hue first so pale and dark tones still match. */
export function nearestNotionColor([r, g, b]: [number, number, number]): NotionColor {
  const hsl = (rgb: [number, number, number]) => {
    const [rr, gg, bb] = rgb.map((v) => v / 255) as [number, number, number];
    const max = Math.max(rr, gg, bb);
    const min = Math.min(rr, gg, bb);
    const l = (max + min) / 2;
    const d = max - min;
    if (!d) return { h: 0, s: 0, l };
    const s = d / (1 - Math.abs(2 * l - 1));
    const h =
      max === rr ? ((gg - bb) / d + 6) % 6 : max === gg ? (bb - rr) / d + 2 : (rr - gg) / d + 4;
    return { h: h * 60, s, l };
  };
  const sample = hsl([r, g, b]);
  if (sample.s < 0.12) return "gray";
  let best: NotionColor = "gray";
  let bestScore = Number.POSITIVE_INFINITY;
  for (const [name, rgb] of Object.entries(COLOR_SWATCHES) as [
    NotionColor,
    [number, number, number],
  ][]) {
    if (name === "gray") continue;
    const swatch = hsl(rgb);
    const dh = Math.min(Math.abs(sample.h - swatch.h), 360 - Math.abs(sample.h - swatch.h)) / 180;
    const ds = Math.abs(sample.s - swatch.s);
    const score = dh * 3 + ds * 0.5 + (name === "brown" && sample.s > 0.6 ? 0.5 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = name;
    }
  }
  return best;
}

export const PAGE_STYLE_EVENT = "easel:page-style";
export type PageStyleEventDetail = {
  pageId: string;
  style: PageStyle;
  fullWidth?: boolean;
  smallText?: boolean;
};
