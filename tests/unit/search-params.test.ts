import {
  EMPTY_SEARCH,
  activeFilterCount,
  editedAfter,
  parseSearchParams,
  searchApiParams,
  searchQueryString,
  withoutFilters,
} from "@/ui/search/search-params";
import { describe, expect, it } from "vitest";

describe("search params", () => {
  it("round-trips a search through the address", () => {
    const filters = {
      ...EMPTY_SEARCH,
      q: "q4 plan",
      teamspaceId: "T1",
      titleOnly: true,
      type: "database" as const,
      edited: "week" as const,
      sort: "edited" as const,
    };
    const query = searchQueryString(filters);
    expect(parseSearchParams(new URLSearchParams(query))).toEqual(filters);
  });

  it("writes only what differs from the defaults", () => {
    expect(searchQueryString({ ...EMPTY_SEARCH, q: "roadmap" })).toBe("?q=roadmap");
    expect(searchQueryString(EMPTY_SEARCH)).toBe("");
  });

  it("ignores values it doesn't know", () => {
    const parsed = parseSearchParams({ q: ["a", "b"], type: "base", sort: "random", edited: "1d" });
    expect(parsed).toEqual({ ...EMPTY_SEARCH, q: "a" });
  });

  it("asks the API with typo tolerance and the edited cut-off", () => {
    const now = new Date("2026-11-13T12:00:00Z");
    const params = searchApiParams(
      { ...EMPTY_SEARCH, q: "plan", type: "page", edited: "day", sort: "created" },
      now,
      { limit: 30, offset: 30 },
    );
    expect(Object.fromEntries(params)).toEqual({
      q: "plan",
      limit: "30",
      offset: "30",
      types: "page",
      after: "2026-11-12T12:00:00.000Z",
      sort: "created",
      typos: "1",
    });
    expect(editedAfter("", now)).toBeNull();
  });

  it("clears filters but keeps the words and the sort", () => {
    const filters = {
      ...EMPTY_SEARCH,
      q: "x",
      createdBy: "U1",
      titleOnly: true,
      sort: "edited" as const,
    };
    expect(activeFilterCount(filters)).toBe(2);
    expect(withoutFilters(filters)).toEqual({ ...EMPTY_SEARCH, q: "x", sort: "edited" });
  });
});
