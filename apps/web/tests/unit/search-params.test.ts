import {
  EMPTY_SEARCH,
  activeFilterCount,
  clearFilter,
  editedAfter,
  editedRange,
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

  it("round-trips every newer filter too", () => {
    const filters = {
      ...EMPTY_SEARCH,
      q: "x",
      type: "row" as const,
      within: "P1",
      createdBy: "U1",
      editedBy: "U2",
      edited: "custom" as const,
      from: "2026-10-01",
      to: "2026-10-31",
      favorites: true,
      shared: true,
    };
    expect(parseSearchParams(new URLSearchParams(searchQueryString(filters)))).toEqual(filters);
    const priv = { ...EMPTY_SEARCH, private: true };
    expect(parseSearchParams(new URLSearchParams(searchQueryString(priv)))).toEqual(priv);
  });

  it("writes only what differs from the defaults", () => {
    expect(searchQueryString({ ...EMPTY_SEARCH, q: "roadmap" })).toBe("?q=roadmap");
    expect(searchQueryString(EMPTY_SEARCH)).toBe("");
  });

  it("ignores values it doesn't know, and keeps one place", () => {
    const parsed = parseSearchParams({ q: ["a", "b"], type: "blob", sort: "random", edited: "1d" });
    expect(parsed).toEqual({ ...EMPTY_SEARCH, q: "a" });
    expect(parseSearchParams({ teamspaceId: "T", within: "P", private: "1" })).toMatchObject({
      teamspaceId: "T",
      within: "",
      private: false,
    });
    // An old "past day" link reads as today; a custom range with no ends is no filter.
    expect(parseSearchParams({ edited: "day" }).edited).toBe("today");
    expect(parseSearchParams({ edited: "custom", from: "nope" }).edited).toBe("");
  });

  it("asks the API with typo tolerance and the edited window", () => {
    const now = new Date("2026-11-13T12:00:00Z");
    const params = searchApiParams(
      { ...EMPTY_SEARCH, q: "plan", type: "page", edited: "week", sort: "created" },
      now,
      { limit: 30, offset: 30, counts: true },
    );
    expect(Object.fromEntries(params)).toEqual({
      q: "plan",
      limit: "30",
      offset: "30",
      kind: "page",
      after: "2026-11-06T12:00:00.000Z",
      sort: "created",
      counts: "1",
      typos: "1",
    });
    expect(editedAfter("", now)).toBeNull();
  });

  it("measures today from local midnight and a custom range by whole days", () => {
    const now = new Date(2026, 10, 13, 15, 30);
    expect(editedRange({ edited: "today", from: "", to: "" }, now).after).toBe(
      new Date(2026, 10, 13).toISOString(),
    );
    expect(editedRange({ edited: "custom", from: "2026-10-01", to: "2026-10-31" }, now)).toEqual({
      after: new Date(2026, 9, 1).toISOString(),
      before: new Date(2026, 10, 1).toISOString(),
    });
  });

  it("clears one filter or all of them; the words and the sort stay", () => {
    const filters = {
      ...EMPTY_SEARCH,
      q: "x",
      createdBy: "U1",
      titleOnly: true,
      private: true,
      sort: "edited" as const,
    };
    expect(activeFilterCount(filters)).toBe(3);
    expect(clearFilter(filters, "where").private).toBe(false);
    expect(activeFilterCount(clearFilter(filters, "titleOnly"))).toBe(2);
    expect(withoutFilters(filters)).toEqual({ ...EMPTY_SEARCH, q: "x", sort: "edited" });
  });
});
