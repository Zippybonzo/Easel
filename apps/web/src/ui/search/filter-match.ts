/**
 * The same filters the server applies, checked on pages quick find already has (recent pages,
 * favourites), so they narrow at once, before or without a request. Pure, so it is tested on
 * its own against the server's meaning of each filter.
 */
import { type SearchFilters, editedRange } from "./search-params";

export type FilterablePage = {
  pageId: string;
  kind: "page" | "database" | "base";
  /** A page inside a database. */
  row?: boolean;
  teamspaceId: string | null;
  /** Ancestors, top first (only the ones the viewer can see). */
  path: { id: string }[];
  createdBy: string | null;
  lastEditedBy?: string | null;
  lastEditedAt: string | null;
  createdAt?: string | null;
  favorite?: boolean;
  shared?: boolean;
};

export function matchesFilters(page: FilterablePage, filters: SearchFilters, now: Date): boolean {
  if (filters.type) {
    const type = page.kind === "page" ? (page.row ? "row" : "page") : page.kind;
    if (type !== filters.type) return false;
  }
  if (filters.teamspaceId && page.teamspaceId !== filters.teamspaceId) return false;
  if (filters.private && page.teamspaceId) return false;
  if (
    filters.within &&
    page.pageId !== filters.within &&
    !page.path.some((p) => p.id === filters.within)
  )
    return false;
  if (filters.createdBy && page.createdBy !== filters.createdBy) return false;
  if (filters.editedBy && (page.lastEditedBy ?? page.createdBy) !== filters.editedBy) return false;
  if (filters.edited) {
    const { after, before } = editedRange(filters, now);
    const at = page.lastEditedAt ?? page.createdAt ?? null;
    if (!at) return false;
    const time = new Date(at).getTime();
    if (after && time < new Date(after).getTime()) return false;
    if (before && time >= new Date(before).getTime()) return false;
  }
  if (filters.favorites && !page.favorite) return false;
  if (filters.shared && !page.shared) return false;
  return true;
}
