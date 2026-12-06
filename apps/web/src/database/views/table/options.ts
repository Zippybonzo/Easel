import type { ViewDTO, ViewOptions } from "../../types";

export type TableOptions = ViewOptions & { wrapColumns?: Record<string, boolean> };

export const tableOptions = (view: ViewDTO): TableOptions => view.options as TableOptions;

/**
 * Whether a column wraps: the column's own choice in this view, else the view's "Wrap all
 * columns", else the property's Lines setting (`propertyWraps`, "Multiple lines"), so a
 * property set to show in full wraps in every table without being set up per view.
 */
export const wrapOf = (options: TableOptions, propertyId: string, propertyWraps = false): boolean =>
  options.wrapColumns?.[propertyId] ?? (options.wrap || propertyWraps);

export const wrapPatch = (options: TableOptions, propertyId: string, on: boolean): ViewOptions =>
  ({ wrapColumns: { ...(options.wrapColumns ?? {}), [propertyId]: on } }) as unknown as ViewOptions;
