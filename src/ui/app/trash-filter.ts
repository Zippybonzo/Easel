/**
 * Trash filters: by who deleted a page and by teamspace. A filter is only offered when it
 * would tell pages apart (two or more different people or places among what's in Trash).
 */

export type TrashRow = {
  archived_by: string | null;
  archived_by_name?: string | null;
  teamspace_id: string | null;
  teamspace_name?: string | null;
};

export type TrashFilters = { by: string; place: string };
export const NO_TRASH_FILTERS: TrashFilters = { by: "", place: "" };

/** The value that stands for pages outside any teamspace you can see. */
export const PRIVATE_PLACE = "private";

const placeOf = (row: TrashRow) => (row.teamspace_name ? row.teamspace_id! : PRIVATE_PLACE);

export type TrashOption = { value: string; label: string };

export function trashFilterOptions(rows: readonly TrashRow[]): {
  by: TrashOption[];
  place: TrashOption[];
} {
  const by = new Map<string, string>();
  const place = new Map<string, string>();
  for (const row of rows) {
    if (row.archived_by && row.archived_by_name) by.set(row.archived_by, row.archived_by_name);
    place.set(placeOf(row), row.teamspace_name ?? "Private and shared");
  }
  const sorted = (map: Map<string, string>, first?: string) =>
    [...map]
      .map(([value, label]) => ({ value, label }))
      .sort(
        (a, b) =>
          Number(b.label === first) - Number(a.label === first) || a.label.localeCompare(b.label),
      );
  return {
    by: by.size > 1 ? sorted(by, "You") : [],
    place: place.size > 1 ? sorted(place) : [],
  };
}

export function matchesTrashFilters(row: TrashRow, filters: TrashFilters): boolean {
  if (filters.by && row.archived_by !== filters.by) return false;
  if (filters.place && placeOf(row) !== filters.place) return false;
  return true;
}
