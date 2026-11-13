/**
 * The search screen keeps what you searched for in its address, so Back from a result, a
 * reload or a shared link brings the same search back. Only what differs from the defaults is
 * written, so a plain search reads `?q=roadmap`.
 */

export type SearchSort = "relevance" | "edited" | "created";
export type SearchEdited = "" | "day" | "week" | "month" | "year";
export type SearchType = "" | "page" | "database";

export type SearchFilters = {
  q: string;
  teamspaceId: string;
  createdBy: string;
  titleOnly: boolean;
  type: SearchType;
  edited: SearchEdited;
  sort: SearchSort;
};

export const EMPTY_SEARCH: SearchFilters = {
  q: "",
  teamspaceId: "",
  createdBy: "",
  titleOnly: false,
  type: "",
  edited: "",
  sort: "relevance",
};

const EDITED_DAYS: Record<Exclude<SearchEdited, "">, number> = {
  day: 1,
  week: 7,
  month: 30,
  year: 365,
};

export const EDITED_LABELS: Record<Exclude<SearchEdited, "">, string> = {
  day: "Past day",
  week: "Past week",
  month: "Past month",
  year: "Past year",
};

export const SORT_LABELS: Record<SearchSort, string> = {
  relevance: "Best match",
  edited: "Last edited",
  created: "Newest",
};

type Params = URLSearchParams | Record<string, string | string[] | undefined>;

const read = (params: Params, key: string): string => {
  if (params instanceof URLSearchParams) return params.get(key) ?? "";
  const value = params[key];
  return (Array.isArray(value) ? value[0] : value) ?? "";
};

const oneOf = <T extends string>(value: string, allowed: readonly T[], fallback: T): T =>
  (allowed as readonly string[]).includes(value) ? (value as T) : fallback;

export function parseSearchParams(params: Params): SearchFilters {
  return {
    q: read(params, "q").slice(0, 200),
    teamspaceId: read(params, "teamspaceId"),
    createdBy: read(params, "createdBy"),
    titleOnly: read(params, "titleOnly") === "1",
    type: oneOf(read(params, "type"), ["page", "database"] as const, ""),
    edited: oneOf(read(params, "edited"), ["day", "week", "month", "year"] as const, ""),
    sort: oneOf(read(params, "sort"), ["edited", "created"] as const, "relevance"),
  };
}

/** The address's query string for these filters: only what differs from the defaults. */
export function searchQueryString(filters: SearchFilters): string {
  const params = new URLSearchParams();
  if (filters.q.trim()) params.set("q", filters.q);
  if (filters.teamspaceId) params.set("teamspaceId", filters.teamspaceId);
  if (filters.createdBy) params.set("createdBy", filters.createdBy);
  if (filters.titleOnly) params.set("titleOnly", "1");
  if (filters.type) params.set("type", filters.type);
  if (filters.edited) params.set("edited", filters.edited);
  if (filters.sort !== "relevance") params.set("sort", filters.sort);
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** The earliest edit an "Edited" filter lets through, or null for any time. */
export function editedAfter(edited: SearchEdited, now: Date): string | null {
  if (!edited) return null;
  return new Date(now.getTime() - EDITED_DAYS[edited] * 86_400_000).toISOString();
}

/** What `/api/search` takes for these filters. */
export function searchApiParams(
  filters: SearchFilters,
  now: Date,
  page: { limit: number; offset?: number },
): URLSearchParams {
  const params = new URLSearchParams({ q: filters.q, limit: String(page.limit) });
  if (page.offset) params.set("offset", String(page.offset));
  if (filters.teamspaceId) params.set("teamspaceId", filters.teamspaceId);
  if (filters.createdBy) params.set("createdBy", filters.createdBy);
  if (filters.titleOnly) params.set("titleOnly", "1");
  if (filters.type) params.set("types", filters.type);
  const after = editedAfter(filters.edited, now);
  if (after) params.set("after", after);
  if (filters.sort !== "relevance") params.set("sort", filters.sort);
  params.set("typos", "1");
  return params;
}

/** How many filters narrow the results (the sort order doesn't). */
export const activeFilterCount = (filters: SearchFilters): number =>
  [filters.teamspaceId, filters.createdBy, filters.titleOnly, filters.type, filters.edited].filter(
    Boolean,
  ).length;

/** The same search with every filter cleared; the words and the sort order stay. */
export const withoutFilters = (filters: SearchFilters): SearchFilters => ({
  ...EMPTY_SEARCH,
  q: filters.q,
  sort: filters.sort,
});
