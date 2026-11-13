import { parseJsonField } from "./inbox";

/**
 * An assignment of one row names the property it was made in ("Assignee"). Inbox shows that
 * on the first line, "Thomas assigned you as Assignee", instead of a lone word on a third line.
 * An assignment across several rows keeps its snippet: the titles of those rows.
 */
export function assignmentRole(kind: string, payload: unknown): string | null {
  if (kind !== "assigned") return null;
  const parsed = parseJsonField(payload);
  if (!parsed || typeof parsed !== "object") return null;
  const { snippet, rowIds } = parsed as { snippet?: unknown; rowIds?: unknown };
  if (Array.isArray(rowIds) && rowIds.length > 1) return null;
  return typeof snippet === "string" && snippet.trim() ? snippet.trim() : null;
}
