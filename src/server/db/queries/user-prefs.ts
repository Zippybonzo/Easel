import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { db, first } from "../client";
import { users } from "../schema";

const MAX_BYTES = 32_000;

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

/** Shallow-merges top-level keys, so each feature owns one key of `users.prefs_json`. */
export async function writeUserPrefs(
  userId: string,
  patch: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const next = { ...(await readUserPrefs(userId)), ...patch };
  if (JSON.stringify(next).length > MAX_BYTES) return readUserPrefs(userId);
  await db()
    .update(users)
    .set({ prefsJson: next, updatedAt: nowIso() })
    .where(eq(users.id, userId));
  return next;
}
