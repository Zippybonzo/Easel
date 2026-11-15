import { badRequest } from "@/lib/errors";
import type { SessionUser } from "../auth/session";
import { all, first, run } from "../db/client";
import type { BacklinksMode } from "../db/schema";
import { filterVisiblePageIds } from "../permissions/resolve";

export const backlinksModes: BacklinksMode[] = ["expanded", "popover", "off"];
export const DEFAULT_BACKLINKS_MODE: BacklinksMode = "popover";
const MAX_BACKLINKS = 200;

export type BacklinkDTO = {
  id: string;
  title: string;
  first_line?: string | null;
  icon_json: string | null;
  kind: string;
  teamspace_id: string | null;
};

export function parseBacklinksMode(value: unknown): BacklinksMode {
  return backlinksModes.includes(value as BacklinksMode)
    ? (value as BacklinksMode)
    : DEFAULT_BACKLINKS_MODE;
}

export async function backlinksMode(pageId: string, workspaceId: string): Promise<BacklinksMode> {
  const row = await first<{ mode: string | null }>(
    "SELECT json_extract(page_settings_json, '$.backlinks') AS mode FROM pages WHERE id = ? AND workspace_id = ?",
    [pageId, workspaceId],
  );
  return parseBacklinksMode(row?.mode);
}

export async function setBacklinksMode(
  pageId: string,
  workspaceId: string,
  mode: BacklinksMode,
): Promise<void> {
  if (!backlinksModes.includes(mode)) throw badRequest("Unknown backlinks mode");
  await run(
    "UPDATE pages SET page_settings_json = json_set(COALESCE(page_settings_json, '{}'), '$.backlinks', ?), updated_at = ? WHERE id = ? AND workspace_id = ?",
    [mode, new Date().toISOString(), pageId, workspaceId],
  );
}

export async function listBacklinks(
  user: SessionUser | null,
  pageId: string,
  workspaceId: string,
): Promise<BacklinkDTO[]> {
  const candidates = await all<BacklinkDTO>(
    `SELECT p.id, p.title, p.first_line, p.icon_json, p.kind, p.teamspace_id
     FROM page_block_index b
     JOIN pages me ON me.id = b.ref_page_id AND me.workspace_id = ?
     JOIN pages p ON p.id = b.page_id AND p.workspace_id = me.workspace_id
     WHERE b.ref_page_id = ? AND p.archived = 0 AND p.id <> me.id
       AND (p.properties_cache_json IS NULL OR json_extract(p.properties_cache_json, '$.__is_template') IS NOT 1)
     GROUP BY p.id
     ORDER BY p.title COLLATE NOCASE, p.id
     LIMIT ?`,
    [workspaceId, pageId, MAX_BACKLINKS],
  );
  if (!candidates.length) return [];
  const visible = await filterVisiblePageIds(
    user,
    candidates.map((c) => c.id),
  );
  return candidates.filter((c) => visible.has(c.id));
}
