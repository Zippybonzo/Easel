import type { PropertyDTO, ViewDTO } from "./types";

type ViewLayout = ViewDTO["layout"];

/** Layouts that draw rows as cards or lines, where Notion starts with the title alone. */
export const CARD_LAYOUTS: ReadonlySet<ViewLayout> = new Set<ViewLayout>([
  "board",
  "gallery",
  "list",
  "calendar",
  "timeline",
  "map",
]);

/**
 * The properties a new view shows. Tables show every property not hidden by default; card
 * layouts start with the title only (never the grouping property or timestamps), and the
 * user turns on whatever else they want.
 */
export function defaultVisibleProperties(
  layout: ViewLayout,
  properties: Pick<PropertyDTO, "id" | "type" | "hiddenByDefault">[],
): string[] {
  if (CARD_LAYOUTS.has(layout))
    return properties.filter((p) => p.type === "title").map((p) => p.id);
  return properties.filter((p) => !p.hiddenByDefault).map((p) => p.id);
}
