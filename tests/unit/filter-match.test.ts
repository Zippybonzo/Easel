import { type FilterablePage, matchesFilters } from "@/ui/search/filter-match";
import { EMPTY_SEARCH, type SearchFilters } from "@/ui/search/search-params";
import { describe, expect, it } from "vitest";

const now = new Date("2026-11-14T12:00:00Z");
const page = (over: Partial<FilterablePage> = {}): FilterablePage => ({
  pageId: "p",
  kind: "page",
  row: false,
  teamspaceId: "T1",
  path: [{ id: "parent" }],
  createdBy: "ann",
  lastEditedBy: null,
  lastEditedAt: "2026-11-10T00:00:00Z",
  favorite: false,
  shared: false,
  ...over,
});
const f = (over: Partial<SearchFilters>): SearchFilters => ({ ...EMPTY_SEARCH, ...over });

describe("matchesFilters", () => {
  it("passes everything with no filters", () => {
    expect(matchesFilters(page(), EMPTY_SEARCH, now)).toBe(true);
  });

  it("checks type, telling rows from pages", () => {
    expect(matchesFilters(page({ row: true }), f({ type: "row" }), now)).toBe(true);
    expect(matchesFilters(page({ row: true }), f({ type: "page" }), now)).toBe(false);
    expect(matchesFilters(page({ kind: "base" }), f({ type: "base" }), now)).toBe(true);
  });

  it("checks where: teamspace, Private, inside a page (itself included)", () => {
    expect(matchesFilters(page(), f({ teamspaceId: "T2" }), now)).toBe(false);
    expect(matchesFilters(page({ teamspaceId: null }), f({ private: true }), now)).toBe(true);
    expect(matchesFilters(page(), f({ private: true }), now)).toBe(false);
    expect(matchesFilters(page(), f({ within: "parent" }), now)).toBe(true);
    expect(matchesFilters(page(), f({ within: "p" }), now)).toBe(true);
    expect(matchesFilters(page(), f({ within: "other" }), now)).toBe(false);
  });

  it("checks people, the creator standing in for an editor", () => {
    expect(matchesFilters(page(), f({ createdBy: "ann" }), now)).toBe(true);
    expect(matchesFilters(page(), f({ editedBy: "ann" }), now)).toBe(true);
    expect(matchesFilters(page({ lastEditedBy: "bob" }), f({ editedBy: "ann" }), now)).toBe(false);
  });

  it("checks the edit window", () => {
    expect(matchesFilters(page(), f({ edited: "week" }), now)).toBe(true);
    expect(matchesFilters(page(), f({ edited: "today" }), now)).toBe(false);
    expect(
      matchesFilters(page(), f({ edited: "custom", from: "2026-11-01", to: "2026-11-09" }), now),
    ).toBe(false);
    expect(matchesFilters(page({ lastEditedAt: null }), f({ edited: "year" }), now)).toBe(false);
  });

  it("checks favourites and shared", () => {
    expect(matchesFilters(page(), f({ favorites: true }), now)).toBe(false);
    expect(matchesFilters(page({ favorite: true }), f({ favorites: true }), now)).toBe(true);
    expect(matchesFilters(page({ shared: true }), f({ shared: true }), now)).toBe(true);
  });
});
