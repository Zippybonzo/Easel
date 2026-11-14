import type { DateBucket } from "./time-series";
import type { FilterGroup, SortSpec } from "./types";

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
  | "button"
  | "form";

export const ELEMENT_TYPES: ElementType[] = [
  "heading",
  "text",
  "divider",
  "number",
  "chart",
  "list",
  "kanban",
  "detail",
  "filter",
  "button",
  "form",
];

/** What pressing a button does. */
export type ButtonAction = "automation" | "form" | "update" | "delete" | "page" | "url";

/** What clicking a record in a list or kanban does. */
export type RecordOpen = "none" | "select" | "panel" | "page";

/**
 * `sourceElementId` of a detail or button that works on the record its page was opened for,
 * rather than on a list's selection.
 */
export const PAGE_RECORD = "@page";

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
  /**
   * Set only inside a published snapshot: `fieldIds` is then the whole list, even when empty,
   * rather than "none picked, use the defaults". Never stored on a draft.
   */
  frozen?: boolean;
  stackFieldId?: string | null;
  /** list: a search box, sorting by a column, rows per page, and the order records start in */
  searchable?: boolean;
  sortable?: boolean;
  pageSize?: number;
  sorts?: SortSpec[];
  /** list / kanban: what a click on a record does, and the record page it opens */
  open?: RecordOpen;
  targetPageId?: string | null;
  /**
   * detail / button: where the record comes from. A list or kanban on the same page (its
   * selection), or `PAGE_RECORD` for the record the page was opened for.
   */
  sourceElementId?: string | null;
  /** detail: fields people may change, a subset of the fields shown */
  editableFieldIds?: string[];
  /** filter control */
  filterFieldId?: string | null;
  /** button */
  action?: ButtonAction;
  automationId?: string | null;
  /** button (open a form) and form element */
  formId?: string | null;
  /** form element: leave out the form's own title and description (the page says it) */
  hideTitle?: boolean;
  /** button (update the record): the values it sets, by field id */
  values?: Record<string, unknown>;
  /** button: asked before the action runs; delete always asks */
  confirm?: string;
  /** button: said once the action has run */
  done?: string;
  /** button (open a URL) */
  url?: string;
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

export type InterfaceLayout = {
  elements: InterfaceElement[];
  /**
   * A record page shows one record of this table: lists open it for the record that was
   * clicked, and its details and buttons work on that record. Record pages stay out of the
   * app's navigation.
   */
  recordTableId?: string | null;
  /** Kept out of the app's navigation (still reachable from buttons). */
  hidden?: boolean;
};

export type InterfaceDTO = {
  id: string;
  /** The app this page belongs to. */
  appId: string | null;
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

/**
 * Where a new element of this size goes: the first free slot reading left to right, top to
 * bottom, so it lands beside what is already there rather than below everything.
 */
export function firstFit(
  elements: InterfaceElement[],
  w: number,
  h: number,
): { x: number; y: number } {
  const bottom = Math.max(0, ...elements.map((e) => e.y + e.h));
  for (let y = 0; y <= bottom; y++)
    for (let x = 0; x + w <= GRID_COLUMNS; x++)
      if (!elements.some((p) => x < p.x + p.w && x + w > p.x && y < p.y + p.h && y + h > p.y))
        return { x, y };
  return { x: 0, y: bottom };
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
