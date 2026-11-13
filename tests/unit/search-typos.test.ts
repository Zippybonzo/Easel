import {
  allowedEdits,
  editDistance,
  forgivesTypos,
  rankByTypos,
  typoScore,
  wordCost,
} from "@/server/search/fuzzy";
import { describe, expect, it } from "vitest";

describe("editDistance", () => {
  it("counts insertions, deletions, substitutions and swaps", () => {
    expect(editDistance("meeting", "meeting", 2)).toBe(0);
    expect(editDistance("meetnig", "meeting", 2)).toBe(1);
    expect(editDistance("reciepe", "recipe", 2)).toBe(1);
    expect(editDistance("roadmpa", "roadmap", 2)).toBe(1);
    expect(editDistance("kitten", "sitting", 3)).toBe(3);
  });

  it("gives up past the limit", () => {
    expect(editDistance("abcdef", "uvwxyz", 2)).toBe(3);
    expect(editDistance("a", "abcdefgh", 2)).toBe(3);
  });
});

describe("wordCost", () => {
  it("takes the start of a word for free, as full-text search does", () => {
    expect(wordCost("meet", "meeting")).toBe(0);
  });

  it("allows edits by word length, none for short words or numbers", () => {
    expect(allowedEdits("map")).toBe(0);
    expect(allowedEdits("plan")).toBe(1);
    expect(allowedEdits("meeting")).toBe(2);
    expect(allowedEdits("2024")).toBe(0);
    expect(wordCost("mpa", "map")).toBeNull();
    expect(wordCost("2025", "2024")).toBeNull();
  });

  it("matches a half-typed word with a typo against the word's start", () => {
    expect(wordCost("meetni", "meeting")).toBe(1);
    expect(wordCost("onbaord", "onboarding")).toBe(1);
  });
});

describe("typoScore", () => {
  it("needs every typed word to match", () => {
    expect(typoScore("Meeting notes", "meetnig notes")).toBe(1);
    expect(typoScore("Meeting notes", "meetnig budget")).toBeNull();
  });

  it("ignores case and accents", () => {
    expect(typoScore("Café menu", "CAFE MNEU")).toBe(1);
  });

  it("reads two title words run together as one", () => {
    expect(typoScore("Road map 2025", "roadmap")).toBe(0);
  });

  it("leaves out queries too short to guess from", () => {
    expect(typoScore("Ab", "ab")).toBeNull();
    expect(typoScore("Anything", "")).toBeNull();
  });
});

describe("rankByTypos", () => {
  const pages = [
    { id: "a", title: "Weekly meeting" },
    { id: "b", title: "Meetings archive" },
    { id: "c", title: "Budget" },
    { id: "d", title: null },
    { id: "e", title: "Meting room bookings" },
  ];

  it("puts the fewest edits first and keeps the given order on ties", () => {
    expect(rankByTypos(pages, "meeting", 10).map((p) => p.id)).toEqual(["a", "b", "e"]);
    expect(rankByTypos(pages, "meetign", 10).map((p) => p.id)).toEqual(["a", "b", "e"]);
  });

  it("stops at the limit", () => {
    expect(rankByTypos(pages, "meeting", 1).map((p) => p.id)).toEqual(["a"]);
  });
});

describe("forgivesTypos", () => {
  it("is false when every word is too short or numeric to guess at", () => {
    expect(forgivesTypos("q3 24")).toBe(false);
    expect(forgivesTypos("q3 plan")).toBe(true);
  });
});
