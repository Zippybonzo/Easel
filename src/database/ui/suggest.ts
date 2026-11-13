import type { FilterGroup, PropertyDTO, SortSpec, ViewDTO } from "../types";

type Prop = Pick<PropertyDTO, "id" | "type" | "name">;
type ViewLike = Pick<ViewDTO, "layout" | "group" | "sorts" | "filter" | "options">;

/** Property types people filter by, most likely first. */
const FILTER_RANK = ["status", "select", "person", "checkbox", "multi_select", "date"];

const filteredIds = (filter: FilterGroup | null | undefined): Set<string> =>
  new Set((filter?.conditions ?? []).flatMap((c) => ("conditions" in c ? [] : [c.property])));

/**
 * The property someone most likely wants to filter by: the one the view is grouped by, then
 * one it is sorted by when that is a choice, then the first status, select, person, checkbox,
 * multi-select or date property. Properties already filtered on are skipped.
 */
export function suggestFilterProperty<P extends Prop>(
  properties: P[],
  view: Pick<ViewLike, "group" | "sorts" | "filter"> | null | undefined,
): P | undefined {
  const used = filteredIds(view?.filter);
  const open = properties.filter((p) => p.type !== "button" && !used.has(p.id));
  const byId = (id: string | undefined) => (id ? open.find((p) => p.id === id) : undefined);
  const grouped = byId(view?.group?.propertyId);
  if (grouped) return grouped;
  for (const sort of view?.sorts ?? []) {
    const sorted = byId(sort.property);
    if (sorted && FILTER_RANK.includes(sorted.type)) return sorted;
  }
  for (const type of FILTER_RANK) {
    const match = open.find((p) => p.type === type);
    if (match) return match;
  }
  return undefined;
}

/**
 * The sort someone most likely adds next: soonest date first, then a priority, newest pages
 * first, status, and the title A to Z. Properties already sorted on are skipped, and the first
 * one left is the fallback.
 */
export function suggestSort(properties: Prop[], sorts: SortSpec[]): SortSpec | null {
  const used = new Set(sorts.map((s) => s.property));
  const open = properties.filter((p) => p.type !== "button" && !used.has(p.id));
  const pick = (test: (p: Prop) => boolean, direction: SortSpec["direction"]) => {
    const match = open.find(test);
    return match ? { property: match.id, direction } : null;
  };
  return (
    pick((p) => p.type === "date", "asc") ??
    pick((p) => p.type === "select" && /priorit/i.test(p.name), "asc") ??
    pick((p) => p.type === "created_time", "desc") ??
    pick((p) => p.type === "last_edited_time", "desc") ??
    pick((p) => p.type === "status", "asc") ??
    pick((p) => p.type === "title", "asc") ??
    pick(() => true, "asc")
  );
}

/**
 * What a new view chose for itself, in a few words, so the person knows without opening the
 * settings: "Grouped by Status", "Dates from Due date". Null when there is nothing to say.
 */
export function newViewNote(view: ViewLike, properties: Prop[]): string | null {
  const name = (id: string | undefined | null) =>
    id ? properties.find((p) => p.id === id)?.name : undefined;
  const options = view.options as Record<string, any>;
  switch (view.layout) {
    case "board": {
      const group = name(view.group?.propertyId);
      return group ? `Grouped by ${group}` : null;
    }
    case "calendar":
    case "timeline": {
      const date = name(options.dateProperty);
      return date ? `Dates from ${date}` : null;
    }
    case "map": {
      const place = name(options.placeProperty);
      return place ? `Places from ${place}` : null;
    }
    case "chart": {
      const axis = name(options.xAxis?.propertyId);
      return axis ? `Counting pages by ${axis}` : null;
    }
    case "feed":
      return view.sorts[0]?.direction === "desc" ? "Newest pages first" : null;
    default:
      return null;
  }
}
