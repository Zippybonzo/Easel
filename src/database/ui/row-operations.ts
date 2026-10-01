import { apiPost } from "@/lib/fetcher";

export type RowAction = "duplicate" | "delete";

export const rowCountLabel = (count: number) => `${count} ${count === 1 ? "row" : "rows"}`;

export const rowActionMessage = (action: RowAction, count: number) =>
  action === "duplicate"
    ? `Duplicated ${rowCountLabel(count)}`
    : `Moved ${rowCountLabel(count)} to trash`;

export const duplicateRows = (databaseId: string, pageIds: string[]) =>
  apiPost(`/api/databases/${databaseId}/duplicate-rows`, { pageIds });

export const deleteRows = (databaseId: string, pageIds: string[]) =>
  apiPost(`/api/databases/${databaseId}/delete-rows`, { pageIds });

/** The address a row opens at as a full page, the same one the sidebar copies. */
export const rowHref = (pageId: string) => `${location.origin}/${pageId}`;

/**
 * The rows a context menu acts on. A right-click on a row that is part of a
 * multi-row selection acts on the whole selection; anywhere else it acts on
 * the one row under the pointer and leaves the selection alone.
 */
export function menuTargets(rowId: string, selection?: readonly string[] | null): string[] {
  const selected = [...new Set(selection ?? [])];
  return selected.length > 1 && selected.includes(rowId) ? selected : [rowId];
}

type Probe = { closest?: (selector: string) => unknown; isContentEditable?: boolean };

// Text-entry controls only: a checkbox or button has nothing in the browser's
// own menu worth keeping, so those fall through to the row menu.
const NATIVE_TARGETS = [
  "textarea",
  "select",
  "a[href]",
  "input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=reset], [type=range], [type=color], [type=file], [type=image])",
].join(", ");

/**
 * Whether a right-click should reach the browser's own menu instead of the row
 * menu, so cut, copy, paste and spell-check keep working in an open cell editor
 * and links keep their address actions. `isContentEditable` is used rather than
 * a `[contenteditable]` selector so that a database embedded in an editor is not
 * mistaken for editable text.
 */
export function wantsNativeMenu(target: Probe | null | undefined): boolean {
  if (!target) return false;
  return target.isContentEditable === true || !!target.closest?.(NATIVE_TARGETS);
}
