import { describe, expect, it } from "vitest";

const { resolveLanguage, styleString } = await import("@/editor/code-highlight");

describe("code highlighting", () => {
  it("maps aliases to shiki languages and skips plain text", () => {
    expect(resolveLanguage("javascript")).toBe("javascript");
    expect(resolveLanguage("JS")).toBe("javascript");
    expect(resolveLanguage("ts")).toBe("typescript");
    expect(resolveLanguage("text")).toBeNull();
    expect(resolveLanguage("")).toBeNull();
    expect(resolveLanguage(undefined)).toBeNull();
    expect(resolveLanguage("klingon")).toBeNull();
  });

  it("serialises dual-theme token styles", () => {
    expect(styleString({ color: "#111", "--shiki-dark": "#eee" })).toBe(
      "color:#111;--shiki-dark:#eee",
    );
    expect(styleString(undefined, "#222")).toBe("color:#222");
    expect(styleString(undefined)).toBe("");
  });
});
