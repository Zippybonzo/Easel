import { between, needsRenumber, positionFor, renumber } from "@/lib/sort-index";
import { describe, expect, it } from "vitest";

describe("sort index", () => {
  it("puts the first item at a positive index", () => {
    expect(between(null, null)).toBe(1024);
  });

  it("appends after the last item", () => {
    expect(between(2048, null)).toBe(2048 + 1024);
  });

  it("prepends before the first item", () => {
    expect(between(null, 1024)).toBe(0);
  });

  it("uses the midpoint between neighbours", () => {
    expect(between(1000, 2000)).toBe(1500);
  });

  it("flags exhausted gaps", () => {
    expect(needsRenumber(1, 1 + 1e-9)).toBe(true);
    expect(needsRenumber(1, 2)).toBe(false);
  });

  it("renumbers with even spacing", () => {
    const result = renumber(["a", "b", "c"]);
    expect(result.map((r) => r.sortIndex)).toEqual([1024, 2048, 3072]);
  });

  it("computes a position for a target index", () => {
    const sorted = [1024, 2048, 3072];
    expect(positionFor(sorted, 0)).toBe(1024 - 1024);
    expect(positionFor(sorted, 1)).toBe(1536);
    expect(positionFor(sorted, 3)).toBe(4096);
  });

  it("keeps midpoints strictly ordered over repeated inserts", () => {
    const low = 1000;
    let high = 2000;
    for (let i = 0; i < 20; i++) {
      const mid = between(low, high);
      expect(mid).toBeGreaterThan(low);
      expect(mid).toBeLessThan(high);
      high = mid;
    }
  });
});
