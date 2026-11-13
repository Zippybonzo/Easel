import { matchRecents, titleRank } from "@/ui/app/quick-find-match";
import { describe, expect, it } from "vitest";

const pages = (...titles: (string | null)[]) => titles.map((title, i) => ({ id: `p${i}`, title }));

describe("quick find recent matches", () => {
  it("needs every word, in any order and case", () => {
    expect(titleRank("Weekly team meeting", "meeting WEEK")).not.toBeNull();
    expect(titleRank("Weekly team meeting", "meeting budget")).toBeNull();
    expect(titleRank("Anything", "   ")).toBeNull();
  });

  it("ranks a title that starts with the query, then word starts, then anywhere", () => {
    expect(titleRank("Roadmap 2027", "road")).toBe(0);
    expect(titleRank("Q3 roadmap", "road")).toBe(1);
    expect(titleRank("Railroad notes", "road")).toBe(2);
    expect(titleRank("Self-review", "rev")).toBe(1);
  });

  it("keeps recency order within a rank and stops at the limit", () => {
    const list = pages("Railroad", "Q3 roadmap", "Roadmap", "Road trip", "Unrelated");
    expect(matchRecents(list, "road").map((p) => p.title)).toEqual([
      "Roadmap",
      "Road trip",
      "Q3 roadmap",
      "Railroad",
    ]);
    expect(matchRecents(list, "road", 2).map((p) => p.title)).toEqual(["Roadmap", "Road trip"]);
  });

  it("matches untitled pages by their shown name", () => {
    expect(matchRecents(pages(null, "Notes"), "untit").map((p) => p.id)).toEqual(["p0"]);
  });

  it("ignores accents, case and emoji, and copes with very long titles", () => {
    expect(titleRank("Café notes", "cafe")).toBe(0);
    expect(titleRank("cafe notes", "CAFÉ")).toBe(0);
    expect(titleRank("Plan \u{1F680}Launch", "launch")).toBe(1);
    expect(titleRank(`${"long ".repeat(2000)}needle`, "needle")).toBe(1);
  });
});
