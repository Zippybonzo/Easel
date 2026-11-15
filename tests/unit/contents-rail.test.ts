import { AUTO_CONTENTS, wantsContents } from "@/lib/contents-rail";
import { describe, expect, it } from "vitest";

const VIEWPORT = 900;

describe("wantsContents", () => {
  it.each<[string, number, number, boolean]>([
    ["a long page with four headings", 4, 2.2, true],
    ["a long page with many headings", 12, 6, true],
    ["a long page with three headings", 3, 5, false],
    ["a short page with many headings", 10, 1.2, false],
    ["exactly two screens and four headings", 4, 2, true],
    ["an empty page", 0, 0.3, false],
  ])("%s", (_name, headings, screens, expected) => {
    expect(
      wantsContents({ headings, height: screens * VIEWPORT, viewport: VIEWPORT, showing: false }),
    ).toBe(expected);
  });

  it("stays while the page is edited near the line, so it does not blink", () => {
    const at = (headings: number, screens: number, showing: boolean) =>
      wantsContents({ headings, height: screens * VIEWPORT, viewport: VIEWPORT, showing });
    expect(at(3, 1.8, false)).toBe(false);
    expect(at(3, 1.8, true)).toBe(true);
    expect(at(AUTO_CONTENTS.keepHeadings - 1, 3, true)).toBe(false);
    expect(at(6, AUTO_CONTENTS.keepScreens - 0.1, true)).toBe(false);
  });

  it("never shows without a measurement", () => {
    expect(wantsContents({ headings: 9, height: 5000, viewport: 0, showing: false })).toBe(false);
    expect(wantsContents({ headings: 9, height: Number.NaN, viewport: 900, showing: true })).toBe(
      false,
    );
  });
});
