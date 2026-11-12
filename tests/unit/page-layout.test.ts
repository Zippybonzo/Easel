import {
  DEFAULT_MODULES,
  DEFAULT_PAGE_STYLE,
  HEADER_PRESETS,
  LAYOUT_KEYS,
  PAGE_HEADERS,
  PAGE_MODULES,
  type PageStyle,
  applyHeaderPreset,
  compactPageStyle,
  effectiveHeader,
  isDefaultPageStyle,
  moduleOn,
  nearestNotionColor,
  pageLayoutAttributes,
  pageStyleAttributes,
  pageTextSize,
  resetKeys,
  resolveModules,
  resolvePageStyle,
  resolvePageWidth,
  resolvedIconPosition,
  setTitleAlign,
  zPageStyle,
} from "@/lib/page-style";
import { describe, expect, it } from "vitest";

const style = (patch: Partial<PageStyle> = {}): PageStyle => ({ ...DEFAULT_PAGE_STYLE, ...patch });

describe("legacy page styles", () => {
  it("reads a style saved before layouts existed without changing it", () => {
    const legacy = { theme: "soft", accent: "blue", titleAlign: "center" };
    const resolved = resolvePageStyle(legacy);
    expect(resolved).toMatchObject(legacy);
    expect(resolved.header).toBe("classic");
    expect(resolved.modules).toEqual(DEFAULT_MODULES);
    expect(compactPageStyle(resolved)).toEqual(legacy);
  });

  it("parses old payloads through the API schema the same way", () => {
    const parsed = zPageStyle.parse({ theme: "outline", headingFont: "serif" });
    expect(compactPageStyle(parsed)).toEqual({ theme: "outline", headingFont: "serif" });
  });

  it("keeps the old full width flag as the source of truth for full width", () => {
    expect(resolvePageWidth(style(), true)).toBe("full");
    expect(resolvePageWidth(style({ width: "narrow" }), true)).toBe("full");
    expect(resolvePageWidth(style({ width: "narrow" }), false)).toBe("narrow");
    expect(resolvePageWidth(style(), false)).toBe("default");
  });

  it("maps small text and the new large size onto one scale", () => {
    expect(pageTextSize(style(), true)).toBe("small");
    expect(pageTextSize(style({ textSize: "large" }), true)).toBe("small");
    expect(pageTextSize(style({ textSize: "large" }), false)).toBe("large");
    expect(pageTextSize(style(), false)).toBe("default");
  });
});

describe("unstyled pages", () => {
  it("adds no new attributes to an unstyled page", () => {
    expect(Object.keys(pageStyleAttributes(DEFAULT_PAGE_STYLE)).sort()).toEqual([
      "data-block-spacing",
      "data-heading-font",
      "data-page-accent",
      "data-page-theme",
      "data-title-align",
    ]);
  });

  it("draws the classic header with the original geometry by default", () => {
    expect(
      pageLayoutAttributes(DEFAULT_PAGE_STYLE, { hasCover: true, hasIcon: true, fullWidth: false }),
    ).toMatchObject({
      "data-page-header": "classic",
      "data-cover-height": "medium",
      "data-cover-fade": false,
      "data-icon-size": "medium",
      "data-icon-position": "left",
      "data-title-size": "default",
      "data-title-weight": "bold",
      "data-page-width": "default",
      "data-has-cover": true,
      "data-has-icon": true,
    });
  });
});

describe("page style validation", () => {
  it("accepts every new layout and appearance value", () => {
    for (const header of PAGE_HEADERS) expect(zPageStyle.safeParse({ header }).success).toBe(true);
    expect(
      zPageStyle.safeParse({
        background: "green",
        headingStyle: "mark",
        calloutStyle: "bar",
        dividerStyle: "dotted",
        linkStyle: "quiet",
        textSize: "large",
        lineHeight: "loose",
        coverHeight: "hero",
        coverFade: true,
        iconSize: "large",
        iconPosition: "inline",
        iconShape: "circle",
        titleSize: "small",
        titleWeight: "regular",
        descriptionPosition: "above",
        descriptionHidden: true,
        width: "wide",
        contentAlign: "left",
        tocMode: "inline",
        subpagesView: "grid",
        propertiesPlacement: "panel",
      }).success,
    ).toBe(true);
  });

  it("rejects bad values, unknown modules, duplicates and the old width flag inside the style", () => {
    expect(zPageStyle.safeParse({ header: "magazine" }).success).toBe(false);
    expect(zPageStyle.safeParse({ coverHeight: 300 }).success).toBe(false);
    expect(zPageStyle.safeParse({ coverFade: "yes" }).success).toBe(false);
    expect(zPageStyle.safeParse({ width: "full" }).success).toBe(false);
    expect(zPageStyle.safeParse({ fullWidth: true }).success).toBe(false);
    expect(zPageStyle.safeParse({ modules: [{ id: "weather", on: true }] }).success).toBe(false);
    expect(
      zPageStyle.safeParse({
        modules: [
          { id: "toc", on: true },
          { id: "toc", on: false },
        ],
      }).success,
    ).toBe(false);
    expect(zPageStyle.safeParse({ modules: [{ id: "toc", on: true, x: 1 }] }).success).toBe(false);
  });

  it("completes a partial module list on the way in", () => {
    const parsed = zPageStyle.parse({ modules: [{ id: "byline", on: true }] });
    expect(parsed.modules.map((m) => m.id).sort()).toEqual([...PAGE_MODULES].sort());
    expect(parsed.modules.find((m) => m.id === "byline")).toEqual({ id: "byline", on: true });
  });
});

describe("modules", () => {
  it("keeps the stored order and slots new modules in next to their neighbours", () => {
    const resolved = resolveModules([
      { id: "content", on: true },
      { id: "verification", on: false },
    ]);
    expect(resolved.map((m) => m.id)).toEqual([
      "content",
      "verification",
      "backlinks",
      "properties",
      "discussion",
      "toc",
      "subpages",
      "byline",
    ]);
    expect(resolved.find((m) => m.id === "verification")?.on).toBe(false);
  });

  it("drops junk and never hides the page content", () => {
    const resolved = resolveModules([
      null,
      "toc",
      { id: "nope", on: true },
      { id: "content", on: false },
      { id: "toc", on: true },
      { id: "toc", on: false },
    ]);
    expect(resolved.filter((m) => m.id === "toc")).toEqual([{ id: "toc", on: true }]);
    expect(resolved.find((m) => m.id === "content")?.on).toBe(true);
    expect(resolved).toHaveLength(PAGE_MODULES.length);
  });

  it("falls back to the defaults for anything that is not a list", () => {
    expect(resolveModules({ toc: true })).toEqual(DEFAULT_MODULES);
    expect(moduleOn(style(), "toc")).toBe(false);
    expect(moduleOn(style(), "backlinks")).toBe(true);
  });

  it("stores modules only when they differ from the default list", () => {
    expect(compactPageStyle(style({ modules: resolveModules(null) }))).toBeNull();
    const moved = resolveModules([{ id: "byline", on: true }]);
    expect(compactPageStyle(style({ modules: moved }))).toEqual({ modules: moved });
  });
});

describe("header presets", () => {
  it("labels every preset", () => {
    for (const header of PAGE_HEADERS) expect(HEADER_PRESETS[header].label).toBeTruthy();
  });

  it("centres the centred preset and keeps classic and centred in step with alignment", () => {
    const centred = applyHeaderPreset(style(), "centered");
    expect(centred).toMatchObject({ header: "centered", titleAlign: "center" });
    expect(setTitleAlign(centred, "left").header).toBe("classic");
    expect(setTitleAlign(style(), "center").header).toBe("centered");
    expect(setTitleAlign(style({ header: "banner" }), "center").header).toBe("banner");
  });

  it("puts the icon beside the title for compact and shrinks the title for minimal", () => {
    expect(resolvedIconPosition(applyHeaderPreset(style(), "compact"))).toBe("inline");
    expect(applyHeaderPreset(style(), "minimal").titleSize).toBe("small");
  });

  it("gives the banner a tall cover and turns the fade off", () => {
    const banner = applyHeaderPreset(style({ coverFade: true }), "banner");
    expect(banner).toMatchObject({ coverHeight: "tall", coverFade: false });
    expect(applyHeaderPreset(style({ coverHeight: "hero" }), "banner").coverHeight).toBe("hero");
  });

  it("falls back to classic when a banner has no cover", () => {
    expect(effectiveHeader(style({ header: "banner" }), false)).toBe("classic");
    expect(effectiveHeader(style({ header: "banner" }), true)).toBe("banner");
    expect(
      pageLayoutAttributes(style({ header: "minimal" }), {
        hasCover: false,
        hasIcon: true,
        fullWidth: false,
      })["data-has-icon"],
    ).toBe(false);
  });

  it("follows the title alignment unless the icon has its own position", () => {
    expect(resolvedIconPosition(style({ titleAlign: "center" }))).toBe("center");
    expect(resolvedIconPosition(style({ titleAlign: "center", iconPosition: "left" }))).toBe(
      "left",
    );
  });
});

describe("resetting", () => {
  it("resets layout without touching appearance", () => {
    const busy = style({ theme: "soft", header: "banner", width: "wide", iconSize: "large" });
    const reset = resetKeys(busy, LAYOUT_KEYS);
    expect(reset.theme).toBe("soft");
    expect(reset.header).toBe("classic");
    expect(isDefaultPageStyle(resetKeys(reset, ["theme"]))).toBe(true);
  });
});

describe("cover colours", () => {
  it("matches samples to the nearest named colour", () => {
    expect(nearestNotionColor([0, 114, 255])).toBe("blue");
    expect(nearestNotionColor([220, 40, 40])).toBe("red");
    expect(nearestNotionColor([249, 140, 20])).toBe("orange");
    expect(nearestNotionColor([113, 178, 128])).toBe("green");
    expect(nearestNotionColor([161, 140, 209])).toBe("purple");
    expect(nearestNotionColor([128, 128, 130])).toBe("gray");
  });
});
