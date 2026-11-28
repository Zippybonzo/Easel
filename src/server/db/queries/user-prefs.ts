import { nowIso } from "@/lib/time";
import { first, raw } from "../client";

// Room for a sidebar layout per workspace (sidebar-prefs.ts) beside the other keys.
const MAX_BYTES = 96_000;

export async function readUserPrefs(userId: string): Promise<Record<string, unknown>> {
  const row = await first<{ prefs_json: string | null }>(
    "SELECT prefs_json FROM users WHERE id = ?",
    [userId],
  );
  try {
    const prefs: unknown = row?.prefs_json ? JSON.parse(row.prefs_json) : null;
    return prefs && typeof prefs === "object" && !Array.isArray(prefs)
      ? (prefs as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Sets top-level keys, so each feature owns one key of `users.prefs_json`. Each key is written
 * at its own JSON path in one statement: a read-modify-write of the whole object would undo
 * what another request (a starter page being recorded, a checklist step) saved in between.
 */
export async function writeUserPrefs(
  userId: string,
  patch: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const keys = Object.keys(patch);
  if (!keys.length) return readUserPrefs(userId);
  const current = await readUserPrefs(userId);
  if (JSON.stringify({ ...current, ...patch }).length > MAX_BYTES) return current;
  const sets = keys.map(() => "?, json(?)").join(", ");
  await raw()
    .prepare(
      `UPDATE users SET prefs_json = json_set(COALESCE(prefs_json, '{}'), ${sets}), updated_at = ? WHERE id = ?`,
    )
    .bind(
      ...keys.flatMap((key) => [`$."${key.replaceAll('"', "")}"`, JSON.stringify(patch[key])]),
      nowIso(),
      userId,
    )
    .run();
  return readUserPrefs(userId);
}
