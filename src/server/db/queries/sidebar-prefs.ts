import { type SidebarPrefs, normalizeSidebarPrefs } from "@/lib/sidebar-prefs";
import { nowIso } from "@/lib/time";
import { raw } from "../client";

const MAX_BYTES = 96_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/**
 * One person's sidebar layouts and tabs in one workspace. Each workspace keeps its own copy under
 * `sidebarByWorkspace`; a workspace they haven't arranged yet starts from the single layout that
 * was saved before layouts were per workspace (`sidebar`), so nobody's sidebar changes shape.
 */
export function sidebarPrefsFor(
  prefs: Record<string, unknown> | null | undefined,
  workspaceId: string,
): SidebarPrefs {
  const own = isRecord(prefs?.sidebarByWorkspace) ? prefs.sidebarByWorkspace[workspaceId] : null;
  return normalizeSidebarPrefs(own ?? prefs?.sidebar);
}

/**
 * Saves one workspace's copy at its own JSON path in a single statement, so arranging the
 * sidebar in one workspace can't undo what another tab saved for a different one.
 */
export async function writeSidebarPrefs(
  userId: string,
  workspaceId: string,
  sidebar: SidebarPrefs,
): Promise<void> {
  const body = JSON.stringify(sidebar);
  if (body.length > MAX_BYTES) return;
  const id = workspaceId.replaceAll('"', "");
  await raw()
    .prepare(
      `UPDATE users SET prefs_json = json_set(
         COALESCE(prefs_json, '{}'),
         '$.sidebarByWorkspace', json(COALESCE(json_extract(prefs_json, '$.sidebarByWorkspace'), '{}')),
         '$.sidebarByWorkspace."${id}"', json(?)
       ), updated_at = ? WHERE id = ?`,
    )
    .bind(body, nowIso(), userId)
    .run();
}
