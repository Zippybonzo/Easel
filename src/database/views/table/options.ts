import type { ViewDTO, ViewOptions } from "../../types";

export type TableOptions = ViewOptions & { wrapColumns?: Record<string, boolean> };

export const tableOptions = (view: ViewDTO): TableOptions => view.options as TableOptions;

export const wrapOf = (options: TableOptions, propertyId: string): boolean =>
  options.wrapColumns?.[propertyId] ?? options.wrap ?? false;

export const wrapPatch = (options: TableOptions, propertyId: string, on: boolean): ViewOptions =>
  ({ wrapColumns: { ...(options.wrapColumns ?? {}), [propertyId]: on } }) as unknown as ViewOptions;
