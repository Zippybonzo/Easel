import {
  CHRISTMAS_ENDS_MS,
  type CustomTheme,
  THEME_PRESETS,
  christmasActive,
  contrast,
  customThemeVars,
  parseCustomThemes,
  parseHex,
  sanitizeCustomTheme,
  sanitizeStoredVars,
  themeIssues,
} from "@/lib/themes";
import { describe, expect, it } from "vitest";

const base: CustomTheme = {
  id: "abcd1234",
  name: "Mine",
  base: "dark",
  bg: "#101820",
  sidebar: "#16202a",
  text: "#eef2f6",
  accent: "#3b82f6",
};

describe("christmas window", () => {
  it("is on until the start of 6 January 2027 UTC", () => {
    expect(christmasActive(Date.UTC(2026, 11, 14))).toBe(true);
    expect(christmasActive(Date.UTC(2027, 0, 5, 23, 59, 59))).toBe(true);
    expect(christmasActive(CHRISTMAS_ENDS_MS)).toBe(false);
    expect(christmasActive(Date.UTC(2027, 0, 6, 0, 0, 1))).toBe(false);
  });
});

describe("custom themes", () => {
  it("accepts every preset", () => {
    for (const p of THEME_PRESETS) expect(themeIssues({ ...p, id: "abcd1234" })).toEqual([]);
  });

  it("rejects unreadable text and bad colours", () => {
    expect(themeIssues({ ...base, text: "#222a33" }).some((i) => i.field === "text")).toBe(true);
    expect(themeIssues({ ...base, accent: "blue" }).some((i) => i.field === "accent")).toBe(true);
    expect(themeIssues({ ...base, name: "  " }).some((i) => i.field === "name")).toBe(true);
  });

  it("derives tokens whose filled accent holds 4.5:1 against white", () => {
    for (const accent of ["#ffeb3b", "#3b82f6", "#ff7aa8", "#00ff88"]) {
      const vars = customThemeVars({ ...base, accent });
      const m = /rgb\((\d+), (\d+), (\d+)\)/.exec(vars["--accent-fill"]);
      const fill = [Number(m?.[1]), Number(m?.[2]), Number(m?.[3])] as [number, number, number];
      expect(contrast(fill, [255, 255, 255])).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps accent words readable on the page tint", () => {
    const vars = customThemeVars({ ...base, accent: "#1d4ed8" });
    const m = /rgb\((\d+), (\d+), (\d+)\)/.exec(vars["--accent-text"]);
    const c = [Number(m?.[1]), Number(m?.[2]), Number(m?.[3])] as [number, number, number];
    expect(contrast(c, parseHex(base.bg) as [number, number, number])).toBeGreaterThan(4.5);
  });

  it("sanitises stored themes and drops bad ones", () => {
    expect(sanitizeCustomTheme({ ...base, name: "x".repeat(80) })?.name).toHaveLength(30);
    expect(sanitizeCustomTheme({ ...base, id: "../x" })).toBeNull();
    expect(sanitizeCustomTheme({ ...base, bg: "red" })).toBeNull();
    const raw = JSON.stringify([base, base, { nope: 1 }, { ...base, id: "zzzz9999" }]);
    expect(parseCustomThemes(raw).map((t) => t.id)).toEqual(["abcd1234", "zzzz9999"]);
    expect(parseCustomThemes("not json")).toEqual([]);
  });

  it("only lets colour-like values through from storage", () => {
    const ok = {
      base: "dark",
      color: "#101820",
      vars: customThemeVars(base),
    };
    expect(sanitizeStoredVars(ok)).not.toBeNull();
    expect(
      sanitizeStoredVars({ ...ok, vars: { "--bg-primary": "red;background:url(x)" } }),
    ).toBeNull();
    expect(sanitizeStoredVars({ ...ok, vars: { background: "#000" } })).toBeNull();
  });
});
