import { readFileSync } from "node:fs";
import { logoSvg } from "@/lib/brand";
import { describe, expect, it } from "vitest";

describe("Easel's logo", () => {
  it("is what the favicon file draws", () => {
    const file = readFileSync(new URL("../../public/logo.svg", import.meta.url), "utf8");
    expect(file.trim()).toBe(logoSvg({ tile: true }));
  });

  it("has no background unless asked for the favicon's tile", () => {
    expect(logoSvg()).not.toContain("<rect");
    expect(logoSvg({ tile: true })).toContain('<rect width="48" height="48" rx="11" fill="#fff"/>');
  });
});
