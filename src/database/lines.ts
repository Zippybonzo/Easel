import type { PropertyDTO } from "./types";

/**
 * How a property's values use lines, wherever they are shown in full: a page's property list,
 * the side peek, and the property's table column. One setting per property, so a long
 * description reads the same way in every place.
 *
 * - `auto` (nothing chosen): a value takes as many lines as it needs once it is long or holds a
 *   line break; short values stay on one line. Table columns stay one line, as they always did.
 * - `multiple`: every value wraps, in pages and in table columns.
 * - `single`: one line everywhere, cut off at the edge.
 */
export type LineMode = "auto" | "multiple" | "single";

/** Property types whose values are text a person might want to read in full. */
export const MULTILINE_TYPES = [
  "title",
  "text",
  "url",
  "email",
  "phone",
  "formula",
  "rollup",
] as const;

/** Past this many characters, a value no longer fits one line of a property list. */
export const LONG_VALUE = 60;

export const supportsLines = (property: Pick<PropertyDTO, "type">) =>
  (MULTILINE_TYPES as readonly string[]).includes(property.type);

export function lineMode(property: Pick<PropertyDTO, "type" | "config">): LineMode {
  if (!supportsLines(property)) return "single";
  const setting = (property.config as { multiline?: unknown } | null | undefined)?.multiline;
  if (setting === true) return "multiple";
  if (setting === false) return "single";
  return "auto";
}

/** The stored form of a mode: `null` clears the choice, so the property decides by itself. */
export const lineModeConfig = (mode: LineMode): { multiline: boolean | null } => ({
  multiline: mode === "multiple" ? true : mode === "single" ? false : null,
});

/** Whether a value, shown in full (a page or peek), takes more than one line. */
export function wrapsInPage(
  property: Pick<PropertyDTO, "type" | "config">,
  text: string | null | undefined,
): boolean {
  const mode = lineMode(property);
  if (mode !== "auto") return mode === "multiple";
  return !!text && (text.length > LONG_VALUE || text.includes("\n"));
}

/** Whether the property's table column wraps when its view has not said either way. */
export const wrapsInTable = (property: Pick<PropertyDTO, "type" | "config">) =>
  lineMode(property) === "multiple";
