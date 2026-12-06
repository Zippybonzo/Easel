import { suggestIcon } from "@/lib/suggest-icon";
import { describe, expect, it } from "vitest";

describe("suggestIcon", () => {
  it("follows the title when it says what the page is for", () => {
    expect(suggestIcon("Weekly meeting")).toBe("🗓️");
    expect(suggestIcon("Q3 roadmap")).toBe("🗺️");
    expect(suggestIcon("Reading list")).toBe("📚");
    expect(suggestIcon("Bug triage")).toBe("🐛");
  });

  it("picks from the calm set otherwise, deterministically for a given roll", () => {
    const a = suggestIcon("Untitled", 0);
    expect(a).toBe(suggestIcon("", 0));
    expect(suggestIcon("Zebra", 0.999)).not.toBe(a);
  });

  it("never returns an empty icon", () => {
    for (let roll = 0; roll < 1; roll += 0.05) expect(suggestIcon("", roll)).toBeTruthy();
  });
});
