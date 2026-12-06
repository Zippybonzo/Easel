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

describe("quick find commands and helpers", () => {
  const commands = [
    { title: "New page", keywords: ["create"] },
    { title: "Switch to dark mode", keywords: ["theme", "appearance"] },
    { title: "Settings", keywords: ["preferences"] },
  ];

  it("finds commands by name first, then by their other words", async () => {
    const { matchCommands } = await import("@/ui/app/quick-find-match");
    expect(matchCommands(commands, "dark").map((c) => c.title)).toEqual(["Switch to dark mode"]);
    expect(matchCommands(commands, "prefer").map((c) => c.title)).toEqual(["Settings"]);
    expect(matchCommands(commands, "set").map((c) => c.title)).toEqual(["Settings"]);
    expect(matchCommands(commands, "").length).toBe(3);
    expect(matchCommands(commands, "zzz")).toEqual([]);
  });

  it("says when compactly", async () => {
    const { shortTime } = await import("@/ui/app/quick-find-match");
    const now = new Date(2026, 10, 14, 12, 0);
    expect(shortTime(new Date(2026, 10, 14, 11, 59, 30).toISOString(), now)).toBe("now");
    expect(shortTime(new Date(2026, 10, 14, 11, 15).toISOString(), now)).toBe("45m");
    expect(shortTime(new Date(2026, 10, 14, 2, 0).toISOString(), now)).toBe("10h");
    expect(shortTime(new Date(2026, 10, 11).toISOString(), now)).toBe("3d");
    expect(shortTime(new Date(2026, 9, 4).toISOString(), now)).toBe("Oct 4");
    expect(shortTime(new Date(2025, 9, 4).toISOString(), now)).toBe("Oct 4, 2025");
    expect(shortTime(null, now)).toBe("");
  });

  it("remembers searches newest first without repeats", async () => {
    const { rememberSearch } = await import("@/ui/app/quick-find-match");
    expect(rememberSearch(["Roadmap", "budget"], "  roadmap ")).toEqual(["roadmap", "budget"]);
    expect(rememberSearch(["a", "b", "c"], "d", 3)).toEqual(["d", "a", "b"]);
    expect(rememberSearch(["a"], "  ")).toEqual(["a"]);
  });
});
