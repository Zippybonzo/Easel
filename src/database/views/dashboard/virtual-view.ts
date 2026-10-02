import type { ViewPatch } from "../../store";
import type { DashboardWidget, ViewDTO, ViewOptions } from "../../types";
import { cleanFilter, dashboardViewLayouts } from "./config";

const KEPT_OPTIONS = [
  "wrap",
  "showVerticalLines",
  "openAs",
  "rowHeight",
  "loadLimit",
  "pageIcons",
  "columnWidths",
  "columnOrder",
  "cardSize",
  "cardPreview",
  "colorColumns",
  "hideEmptyGroups",
  "fitImage",
  "dateProperty",
  "endDateProperty",
  "showWeekends",
  "startWeekOn",
  "mode",
] as const;

export const pickViewOptions = (options: ViewOptions): ViewOptions => {
  const kept: Record<string, unknown> = {};
  for (const key of KEPT_OPTIONS) if (options[key] !== undefined) kept[key] = options[key];
  return kept as ViewOptions;
};

/** Folds a change a view made to itself (a resized column, a new group) back into the widget. */
export function applyViewPatch(widget: DashboardWidget, patch: ViewPatch): DashboardWidget {
  if (!widget.view) return widget;
  const view = { ...widget.view };
  const next: DashboardWidget = { ...widget, view };
  if (patch.filter !== undefined) next.filter = patch.filter;
  if (patch.sorts !== undefined) next.sorts = patch.sorts;
  if (patch.group !== undefined) next.group = patch.group;
  if (patch.name !== undefined) next.title = patch.name;
  if (patch.visibleProperties !== undefined) view.visibleProperties = patch.visibleProperties;
  if (patch.layout && (dashboardViewLayouts as readonly string[]).includes(patch.layout))
    view.layout = patch.layout as (typeof dashboardViewLayouts)[number];
  if (patch.options) view.options = pickViewOptions({ ...view.options, ...patch.options });
  return next;
}

/** The view a widget shows, built in memory from its settings. */
export function virtualViewOf(
  widget: DashboardWidget,
  containerId: string,
  expanded = false,
): ViewDTO {
  const options = widget.view?.options ?? {};
  return {
    id: widget.id,
    databaseId: widget.sourceId,
    name: widget.title ?? "",
    layout: widget.view?.layout ?? "table",
    icon: null,
    sortIndex: 0,
    filter: cleanFilter(widget.filter),
    sorts: widget.sorts ?? [],
    group: widget.group ?? null,
    subGroup: null,
    visibleProperties: widget.view?.visibleProperties ?? null,
    options: {
      openAs: "side",
      ...options,
      loadLimit: expanded ? Math.max(50, options.loadLimit ?? 0) : (options.loadLimit ?? 10),
      showTitle: false,
    },
    isDefault: false,
    locked: false,
    ownerBlockId: null,
    containerId,
  };
}
