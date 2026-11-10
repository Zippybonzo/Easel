import type { DateBucket } from "./time-series";
import type { FilterGroup } from "./types";

export const GRID_COLUMNS = 12;

export type ElementType =
  | "heading"
  | "text"
  | "divider"
  | "number"
  | "chart"
  | "list"
  | "kanban"
  | "detail"
  | "filter"
  | "button";

export type ElementConfig = {
  title?: string;
  text?: string;
  tableId?: string | null;
  viewId?: string | null;
  /** number / chart */
  fn?: "count" | "sum" | "avg" | "min" | "max";
  valueFieldId?: string | null;
  groupFieldId?: string | null;
  chart?: "bar" | "line" | "area" | "pie" | "donut";
  /** chart over a date field: one point per period, optionally as a running total */
  bucket?: DateBucket | null;
  cumulative?: boolean;
  format?: "plain" | "currency" | "percent";
  /** list / kanban / detail */
  fieldIds?: string[];
  stackFieldId?: string | null;
  /** detail: which list element supplies the selected record */
  sourceElementId?: string | null;
  /** filter control */
  filterFieldId?: string | null;
  /** button */
  action?: "automation" | "form";
  automationId?: string | null;
  formId?: string | null;
  label?: string;
  color?: string;
};

export type InterfaceElement = {
  id: string;
  type: ElementType;
  x: number;
  y: number;
  w: number;
  h: number;
  config: ElementConfig;
};

export type InterfaceLayout = { elements: InterfaceElement[] };

export type InterfaceDTO = {
  id: string;
  name: string;
  position: number;
  layout: InterfaceLayout;
  createdAt: string;
  updatedAt: string;
};

/** Values of every filter control on a page, applied to elements bound to the same table. */
export type FilterState = Record<string, { fieldId: string; tableId: string; value: unknown }>;

export function filterFromControls(
  controls: FilterState,
  tableId: string | null | undefined,
  fieldTypes: Map<string, string>,
): FilterGroup | null {
  if (!tableId) return null;
  const conditions = Object.values(controls)
    .filter(
      (c) => c.tableId === tableId && c.value !== null && c.value !== undefined && c.value !== "",
    )
    .map((c) => {
      const type = fieldTypes.get(c.fieldId);
      const operator =
        type === "single_select"
          ? "is"
          : type === "multi_select" || type === "user"
            ? "has_any_of"
            : type === "checkbox"
              ? c.value
                ? "checked"
                : "unchecked"
              : type === "date"
                ? "is_within"
                : ["number", "currency", "percent", "rating"].includes(type ?? "")
                  ? "eq"
                  : "contains";
      return { fieldId: c.fieldId, operator, value: c.value };
    });
  return conditions.length ? { op: "and", conditions } : null;
}

/** Packs elements upward so a layout never has holes after a move or delete. */
export function compact(elements: InterfaceElement[]): InterfaceElement[] {
  const sorted = [...elements].sort((a, b) => a.y - b.y || a.x - b.x);
  const placed: InterfaceElement[] = [];
  for (const el of sorted) {
    let y = 0;
    for (;;) {
      const clash = placed.some(
        (p) => el.x < p.x + p.w && el.x + el.w > p.x && y < p.y + p.h && y + el.h > p.y,
      );
      if (!clash) break;
      y++;
    }
    placed.push({ ...el, y: Math.min(el.y, y) <= y ? y : el.y });
  }
  return placed;
}
