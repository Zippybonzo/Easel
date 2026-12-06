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
 * What a timeline shows beside each bar until someone picks: the first person and the first
 * status, as Notion's timeline does (an avatar and a status pill after the card).
 */
export function timelineDefaultProperties(
  properties: Pick<PropertyDTO, "id" | "type">[],
): string[] {
  const person = properties.find((p) => p.type === "person");
  const status = properties.find((p) => p.type === "status");
  return [person?.id, status?.id].filter((id): id is string => !!id);
}

/**
 * The properties a new view shows. Tables show every property not hidden by default; card
 * layouts start with the title only (never the grouping property or timestamps), and the
 * user turns on whatever else they want. A timeline also starts with its person and status,
 * which it draws beside each bar.
 */
export function defaultVisibleProperties(
  layout: ViewLayout,
  properties: Pick<PropertyDTO, "id" | "type" | "hiddenByDefault">[],
): string[] {
  if (layout === "timeline")
    return [
      ...properties.filter((p) => p.type === "title").map((p) => p.id),
      ...timelineDefaultProperties(properties),
    ];
  if (CARD_LAYOUTS.has(layout))
    return properties.filter((p) => p.type === "title").map((p) => p.id);
  return properties.filter((p) => !p.hiddenByDefault).map((p) => p.id);
}
