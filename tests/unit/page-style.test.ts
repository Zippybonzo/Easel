import { parseLastUsed, pushLastUsed } from "@/editor/last-colors";
import {
  DEFAULT_PAGE_STYLE,
  PAGE_THEMES,
  THEME_PRESETS,
  applyThemePreset,
  compactPageStyle,
  isDefaultPageStyle,
  pageStyleAttributes,
  resolvePageStyle,
  zPageStyle,
} from "@/lib/page-style";
import { describe, expect, it } from "vitest";

describe("page style validation", () => {
  it("fills every field with its default", () => {
    expect(zPageStyle.parse({})).toEqual(DEFAULT_PAGE_STYLE);
    expect(zPageStyle.parse({ theme: "soft" })).toEqual({ ...DEFAULT_PAGE_STYLE, theme: "soft" });
  });

  it("accepts every theme and the ten accent colours", () => {
    for (const theme of PAGE_THEMES) expect(zPageStyle.safeParse({ theme }).success).toBe(true);
    for (const accent of ["default", "gray", "blue", "red", "pink"])
      expect(zPageStyle.safeParse({ accent }).success).toBe(true);
  });

  it("rejects unknown values and unknown keys", () => {
    expect(zPageStyle.safeParse({ theme: "neon" }).success).toBe(false);
    expect(zPageStyle.safeParse({ accent: "#ff0000" }).success).toBe(false);
    expect(zPageStyle.safeParse({ spacing: "huge" }).success).toBe(false);
    expect(zPageStyle.safeParse({ headingFont: "comic" }).success).toBe(false);
    expect(zPageStyle.safeParse({ titleAlign: "right" }).success).toBe(false);
    expect(zPageStyle.safeParse({ background: "teal" }).success).toBe(false);
    expect(zPageStyle.safeParse({ backgroundImage: "red" }).success).toBe(false);
  });

  it("never lets a stored bad value reset the other fields", () => {
    expect(resolvePageStyle(null)).toEqual(DEFAULT_PAGE_STYLE);
    expect(resolvePageStyle("soft")).toEqual(DEFAULT_PAGE_STYLE);
    expect(resolvePageStyle({ theme: "neon", accent: "green", spacing: "compact" })).toEqual({
      ...DEFAULT_PAGE_STYLE,
      accent: "green",
      spacing: "compact",
    });
  });

  it("stores only what differs from the defaults", () => {
    expect(compactPageStyle(DEFAULT_PAGE_STYLE)).toBeNull();
    expect(
      compactPageStyle({ ...DEFAULT_PAGE_STYLE, theme: "outline", titleAlign: "center" }),
    ).toEqual({ theme: "outline", titleAlign: "center" });
    expect(isDefaultPageStyle(resolvePageStyle(compactPageStyle(DEFAULT_PAGE_STYLE)))).toBe(true);
  });
});

describe("theme presets", () => {
  it("has a label and description for every theme", () => {
    for (const theme of PAGE_THEMES) {
      expect(THEME_PRESETS[theme].label).toBeTruthy();
      expect(THEME_PRESETS[theme].description).toBeTruthy();
    }
  });

  it("gives the accent theme a colour and keeps one already chosen", () => {
    expect(applyThemePreset(DEFAULT_PAGE_STYLE, "accent")).toMatchObject({
      theme: "accent",
      accent: "blue",
    });
    expect(applyThemePreset({ ...DEFAULT_PAGE_STYLE, accent: "pink" }, "accent").accent).toBe(
      "pink",
    );
  });

  it("tightens spacing for compact and keeps the other knobs", () => {
    const start = {
      ...DEFAULT_PAGE_STYLE,
      headingFont: "serif" as const,
      titleAlign: "center" as const,
    };
    const compact = applyThemePreset(start, "compact");
    expect(compact).toMatchObject({ theme: "compact", spacing: "compact", headingFont: "serif" });
    expect(applyThemePreset(compact, "default").spacing).toBe("default");
    expect(applyThemePreset(compact, "soft")).toMatchObject({
      theme: "soft",
      titleAlign: "center",
    });
  });

  it("puts every knob on the container as a data attribute", () => {
    expect(
      pageStyleAttributes({
        ...DEFAULT_PAGE_STYLE,
        theme: "outline",
        accent: "red",
        headingFont: "mono",
        spacing: "comfortable",
        titleAlign: "center",
      }),
    ).toEqual({
      "data-page-theme": "outline",
      "data-page-accent": "red",
      "data-heading-font": "mono",
      "data-block-spacing": "comfortable",
      "data-title-align": "center",
    });
  });
});

describe("last used colours", () => {
  it("parses only valid entries and survives junk", () => {
    expect(parseLastUsed(null)).toEqual([]);
    expect(parseLastUsed("not json")).toEqual([]);
    expect(parseLastUsed('{"kind":"text"}')).toEqual([]);
    expect(
      parseLastUsed(
        JSON.stringify([
          { kind: "text", color: "red" },
          { kind: "background", color: "teal" },
          { kind: "border", color: "red" },
          { kind: "background", color: "yellow" },
        ]),
      ),
    ).toEqual([
      { kind: "text", color: "red" },
      { kind: "background", color: "yellow" },
    ]);
  });

  it("moves a repeat to the front and keeps three", () => {
    let list = pushLastUsed([], { kind: "text", color: "red" });
    list = pushLastUsed(list, { kind: "background", color: "blue" });
    list = pushLastUsed(list, { kind: "text", color: "green" });
    list = pushLastUsed(list, { kind: "text", color: "red" });
    expect(list).toEqual([
      { kind: "text", color: "red" },
      { kind: "text", color: "green" },
      { kind: "background", color: "blue" },
    ]);
    list = pushLastUsed(list, { kind: "background", color: "pink" });
    expect(list).toHaveLength(3);
    expect(list[0]).toEqual({ kind: "background", color: "pink" });
  });
});
