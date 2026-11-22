import { first, run } from "../db/client";
import { type PermissionLevel, atLeast } from "../permissions/types";

/**
 * Where a page's "Commenters can suggest edits" setting lives: a database row follows its
 * database, everything else (a page, a database, a base) has its own.
 */
async function settingsPageOf(pageId: string): Promise<string> {
  const row = await first<{ parent_type: string; database_id: string | null }>(
    "SELECT parent_type, database_id FROM pages WHERE id = ?",
    [pageId],
  );
  return row?.parent_type === "database" && row.database_id ? row.database_id : pageId;
}

/** On unless someone with full access turned it off. */
export async function commenterSuggestionsAllowed(pageId: string): Promise<boolean> {
  const row = await first<{ allowed: number | null }>(
    "SELECT json_extract(page_settings_json, '$.commenterSuggestions') AS allowed FROM pages WHERE id = ?",
    [await settingsPageOf(pageId)],
  );
  return row?.allowed !== 0;
}

export async function setCommenterSuggestions(pageId: string, on: boolean): Promise<void> {
  await run(
    "UPDATE pages SET page_settings_json = json_set(COALESCE(page_settings_json, '{}'), '$.commenterSuggestions', json(?)) WHERE id = ?",
    [on ? "true" : "false", await settingsPageOf(pageId)],
  );
}

export type SuggestionRights = {
  /** May propose edits (edit access, or comment access while commenters may suggest). */
  suggest: boolean;
  /** May accept and reject other people's suggestions. */
  resolve: boolean;
};

export function suggestionRights(level: PermissionLevel, commentersMay: boolean): SuggestionRights {
  const resolve = atLeast(level, "edit");
  return { resolve, suggest: resolve || (level === "comment" && commentersMay) };
}
