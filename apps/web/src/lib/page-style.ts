import { z } from "zod";
import { notionColors } from "./colors";
import {
  BLOCK_SPACINGS,
  CALLOUT_STYLES,
  CONTENT_ALIGNS,
  COVER_HEIGHTS,
  DEFAULT_MODULES,
  DEFAULT_PAGE_STYLE,
  DESCRIPTION_POSITIONS,
  DIVIDER_STYLES,
  HEADING_FONTS,
  HEADING_STYLES,
  ICON_POSITIONS,
  ICON_SHAPES,
  ICON_SIZES,
  LINE_HEIGHTS,
  LINK_STYLES,
  PAGE_HEADERS,
  PAGE_MODULES,
  PAGE_THEMES,
  PAGE_WIDTHS,
  PROPERTY_PLACEMENTS,
  SUBPAGE_VIEWS,
  TEXT_SIZES,
  TITLE_ALIGNS,
  TITLE_SIZES,
  TITLE_WEIGHTS,
  TOC_MODES,
  resolveModules,
} from "./page-style-core";

// Everything else about a page's style lives in ./page-style-core, which client code imports
// directly so its bundles don't carry zod. Server code and tests read it all from here.
export * from "./page-style-core";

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
