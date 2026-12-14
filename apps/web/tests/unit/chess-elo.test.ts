import { expectedScore, kFactor, ratingChange, ratingChanges } from "@/lib/chess/elo";
import { describe, expect, it } from "vitest";

describe("Elo", () => {
  it("expects an even match between equals and 10:1 odds at 400 points", () => {
    expect(expectedScore(1200, 1200)).toBeCloseTo(0.5, 10);
    expect(expectedScore(1600, 1200)).toBeCloseTo(10 / 11, 10);
    expect(expectedScore(1200, 1600)).toBeCloseTo(1 / 11, 10);
    expect(expectedScore(1500, 1300) + expectedScore(1300, 1500)).toBeCloseTo(1, 12);
  });

  it("uses K 40 for new players, 20 after 30 games, 10 from 2400", () => {
    expect(kFactor(0, 1200)).toBe(40);
    expect(kFactor(29, 2500)).toBe(40);
    expect(kFactor(30, 1500)).toBe(20);
    expect(kFactor(500, 2399)).toBe(20);
    expect(kFactor(30, 2400)).toBe(10);
  });

  it("moves two new equals by ±20 for a win and not at all for a draw", () => {
    const p = { rating: 1200, games: 0 };
    expect(ratingChanges(p, p, "1-0")).toEqual({ white: 20, black: -20 });
    expect(ratingChanges(p, p, "0-1")).toEqual({ white: -20, black: 20 });
    expect(ratingChanges(p, p, "1/2-1/2")).toEqual({ white: 0, black: 0 });
  });

  it("rewards the upset and barely rewards the favourite", () => {
    const strong = { rating: 1600, games: 100 };
    const weak = { rating: 1200, games: 100 };
    // Expected score for the favourite is 0.909: K20 × 0.091 = 1.8 → 2.
    expect(ratingChange(strong, weak, 1)).toBe(2);
    expect(ratingChange(weak, strong, 0)).toBe(-2);
    // The upset: K20 × 0.909 = 18.2 → 18.
    expect(ratingChange(weak, strong, 1)).toBe(18);
    expect(ratingChange(strong, weak, 0)).toBe(-18);
    // A draw gives the weaker player the difference.
    expect(ratingChange(weak, strong, 0.5)).toBe(8);
    expect(ratingChange(strong, weak, 0.5)).toBe(-8);
  });

  it("uses each player's own K, so a veteran and a newcomer don't mirror each other", () => {
    const veteran = { rating: 1200, games: 100 };
    const rookie = { rating: 1200, games: 0 };
    expect(ratingChanges(veteran, rookie, "1-0")).toEqual({ white: 10, black: -20 });
  });

  it("never drops below the floor", () => {
    const low = { rating: 105, games: 0 };
    const other = { rating: 105, games: 0 };
    expect(ratingChange(low, other, 0)).toBe(100 - 105);
    expect(ratingChange({ rating: 100, games: 0 }, other, 0)).toBe(0);
  });

  it("always returns whole numbers", () => {
    for (const [a, b] of [
      [1337, 1411],
      [1800, 1203],
      [2650, 2711],
    ] as const)
      for (const score of [0, 0.5, 1] as const)
        expect(
          Number.isInteger(ratingChange({ rating: a, games: 31 }, { rating: b, games: 31 }, score)),
        ).toBe(true);
  });
});
