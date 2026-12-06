/**
 * One description of a search, shared by quick find and the search screen. The search screen
 * keeps it in its address, so Back from a result, a reload or a shared link brings the same
 * search back, and quick find's "See all results" carries every filter over. Only what differs
 * from the defaults is written, so a plain search reads `?q=roadmap`.
 */

export type SearchSort = "relevance" | "edited" | "created";
export type SearchEdited = "" | "today" | "week" | "month" | "year" | "custom";
/** "page" is a page outside a database; "row" is a page inside one. */
export type SearchType = "" | "page" | "row" | "database" | "base";

export type SearchFilters = {
  q: string;
  type: SearchType;
  /** Where: at most one of a teamspace, Private, or inside a page. */
  teamspaceId: string;
  private: boolean;
  within: string;
  createdBy: string;
  editedBy: string;
  edited: SearchEdited;
  /** With `edited: "custom"`: the first and last day, `YYYY-MM-DD`, either may be empty. */
  from: string;
  to: string;
  titleOnly: boolean;
  favorites: boolean;
  shared: boolean;
  sort: SearchSort;
};

export const EMPTY_SEARCH: SearchFilters = {
  q: "",
  type: "",
  teamspaceId: "",
  private: false,
  within: "",
  createdBy: "",
  editedBy: "",
  edited: "",
  from: "",
  to: "",
  titleOnly: false,
  favorites: false,
  shared: false,
  sort: "relevance",
};

export const TYPE_LABELS: Record<Exclude<SearchType, "">, string> = {
  page: "Pages",
  row: "Rows",
  database: "Databases",
  base: "Bases",
};

export const EDITED_LABELS: Record<Exclude<SearchEdited, "" | "custom">, string> = {
  today: "Today",
  week: "Past week",
  month: "Past month",
  year: "Past year",
};

export const SORT_LABELS: Record<SearchSort, string> = {
  relevance: "Best match",
  edited: "Last edited",
  created: "Newest",
};

const EDITED_DAYS: Record<"week" | "month" | "year", number> = { week: 7, month: 30, year: 365 };
const DATE = /^\d{4}-\d{2}-\d{2}$/;

type Params = URLSearchParams | Record<string, string | string[] | undefined>;

const read = (params: Params, key: string): string => {
  if (params instanceof URLSearchParams) return params.get(key) ?? "";
  const value = params[key];
  return (Array.isArray(value) ? value[0] : value) ?? "";
};

const oneOf = <T extends string>(value: string, allowed: readonly T[], fallback: T): T =>
  (allowed as readonly string[]).includes(value) ? (value as T) : fallback;

const dateOrEmpty = (value: string) => (DATE.test(value) ? value : "");

export function parseSearchParams(params: Params): SearchFilters {
  const teamspaceId = read(params, "teamspaceId");
  const within = teamspaceId ? "" : read(params, "within");
  const edited = read(params, "edited");
  const from = dateOrEmpty(read(params, "from"));
  const to = dateOrEmpty(read(params, "to"));
  const parsedEdited = oneOf(
    // Older links said "day" for the past day.
    edited === "day" ? "today" : edited,
    ["today", "week", "month", "year", "custom"] as const,
    "",
  );
  return {
    q: read(params, "q").slice(0, 200),
    type: oneOf(read(params, "type"), ["page", "row", "database", "base"] as const, ""),
    teamspaceId,
    private: !teamspaceId && !within && read(params, "private") === "1",
    within,
    createdBy: read(params, "createdBy"),
    editedBy: read(params, "editedBy"),
    edited: parsedEdited === "custom" && !from && !to ? "" : parsedEdited,
    from: parsedEdited === "custom" ? from : "",
    to: parsedEdited === "custom" ? to : "",
    titleOnly: read(params, "titleOnly") === "1",
    favorites: read(params, "favorites") === "1",
    shared: read(params, "shared") === "1",
    sort: oneOf(read(params, "sort"), ["edited", "created"] as const, "relevance"),
  };
}

/** The address's query string for these filters: only what differs from the defaults. */
export function searchQueryString(filters: SearchFilters): string {
  const params = new URLSearchParams();
  if (filters.q.trim()) params.set("q", filters.q);
  if (filters.type) params.set("type", filters.type);
  if (filters.teamspaceId) params.set("teamspaceId", filters.teamspaceId);
  else if (filters.within) params.set("within", filters.within);
  else if (filters.private) params.set("private", "1");
  if (filters.createdBy) params.set("createdBy", filters.createdBy);
  if (filters.editedBy) params.set("editedBy", filters.editedBy);
  if (filters.edited) params.set("edited", filters.edited);
  if (filters.edited === "custom") {
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
  }
  if (filters.titleOnly) params.set("titleOnly", "1");
  if (filters.favorites) params.set("favorites", "1");
  if (filters.shared) params.set("shared", "1");
  if (filters.sort !== "relevance") params.set("sort", filters.sort);
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** Local midnight at the start of a `YYYY-MM-DD` day. */
const startOfDay = (day: string): Date => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y!, m! - 1, d!);
};

/** The window an "Edited" filter lets through, as ISO instants (null for open ends). */
export function editedRange(
  filters: Pick<SearchFilters, "edited" | "from" | "to">,
  now: Date,
): { after: string | null; before: string | null } {
  switch (filters.edited) {
    case "":
      return { after: null, before: null };
    case "today": {
      const midnight = new Date(now);
      midnight.setHours(0, 0, 0, 0);
      return { after: midnight.toISOString(), before: null };
    }
    case "custom": {
      const before = filters.to ? startOfDay(filters.to) : null;
      before?.setDate(before.getDate() + 1);
      return {
        after: filters.from ? startOfDay(filters.from).toISOString() : null,
        before: before ? before.toISOString() : null,
      };
    }
    default:
      return {
        after: new Date(now.getTime() - EDITED_DAYS[filters.edited] * 86_400_000).toISOString(),
        before: null,
      };
  }
}

/** The earliest edit an "Edited" filter lets through, or null for any time. */
export function editedAfter(edited: SearchEdited, now: Date): string | null {
  return editedRange({ edited, from: "", to: "" }, now).after;
}

/** What `/api/search` takes for these filters (the words may be empty when a filter is set). */
export function searchApiParams(
  filters: SearchFilters,
  now: Date,
  page: { limit: number; offset?: number; counts?: boolean },
): URLSearchParams {
  const params = new URLSearchParams({ q: filters.q, limit: String(page.limit) });
  if (page.offset) params.set("offset", String(page.offset));
  if (filters.type) params.set("kind", filters.type);
  if (filters.teamspaceId) params.set("teamspaceId", filters.teamspaceId);
  else if (filters.within) params.set("within", filters.within);
  else if (filters.private) params.set("private", "1");
  if (filters.createdBy) params.set("createdBy", filters.createdBy);
  if (filters.editedBy) params.set("editedBy", filters.editedBy);
  const { after, before } = editedRange(filters, now);
  if (after) params.set("after", after);
  if (before) params.set("before", before);
  if (filters.titleOnly) params.set("titleOnly", "1");
  if (filters.favorites) params.set("favorites", "1");
  if (filters.shared) params.set("shared", "1");
  if (filters.sort !== "relevance") params.set("sort", filters.sort);
  if (page.counts) params.set("counts", "1");
  params.set("typos", "1");
  return params;
}

/** The filters that narrow the results, in a fixed order (the sort order isn't one). */
export type FilterKey =
  | "type"
  | "where"
  | "createdBy"
  | "editedBy"
  | "edited"
  | "titleOnly"
  | "favorites"
  | "shared";

export const FILTER_KEYS: readonly FilterKey[] = [
  "type",
  "where",
  "createdBy",
  "editedBy",
  "edited",
  "titleOnly",
  "favorites",
  "shared",
];

export function isFilterSet(filters: SearchFilters, key: FilterKey): boolean {
  switch (key) {
    case "where":
      return !!(filters.teamspaceId || filters.private || filters.within);
    case "type":
    case "createdBy":
    case "editedBy":
    case "edited":
      return !!filters[key];
    default:
      return filters[key];
  }
}

/** The same filters with one of them cleared. */
export function clearFilter(filters: SearchFilters, key: FilterKey): SearchFilters {
  switch (key) {
    case "where":
      return { ...filters, teamspaceId: "", private: false, within: "" };
    case "edited":
      return { ...filters, edited: "", from: "", to: "" };
    case "type":
    case "createdBy":
    case "editedBy":
      return { ...filters, [key]: "" };
    default:
      return { ...filters, [key]: false };
  }
}

/** How many filters narrow the results (the sort order doesn't). */
export const activeFilterCount = (filters: SearchFilters): number =>
  FILTER_KEYS.filter((key) => isFilterSet(filters, key)).length;

/** The same search with every filter cleared; the words and the sort order stay. */
export const withoutFilters = (filters: SearchFilters): SearchFilters => ({
  ...EMPTY_SEARCH,
  q: filters.q,
  sort: filters.sort,
});
