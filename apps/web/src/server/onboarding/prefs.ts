import {
  type OnboardingClientPatch,
  type OnboardingPrefs,
  applyClientPatch,
  normalizeOnboarding,
} from "@/lib/onboarding";
import { raw } from "../db/client";
import { readUserPrefs } from "../db/queries/user-prefs";

/**
 * Saves what the browser may change (steps, hidden, finished) without rewriting the rest of
 * `prefs_json`: each field is set at its own JSON path, so a starter page being recorded by
 * another request at the same moment is never overwritten.
 */
export async function saveOnboardingPatch(
  userId: string,
  patch: OnboardingClientPatch,
): Promise<OnboardingPrefs> {
  const stored = normalizeOnboarding((await readUserPrefs(userId)).onboarding);
  const next = applyClientPatch(stored, patch);
  await raw()
    .prepare(
      `UPDATE users SET prefs_json = json_set(COALESCE(prefs_json, '{}'),
         '$.onboarding.steps', json(?),
         '$.onboarding.dismissedAt', ?,
         '$.onboarding.completedAt', ?,
         '$.onboarding.updatedAt', ?)
       WHERE id = ?`,
    )
    .bind(
      JSON.stringify(next.steps),
      next.dismissedAt ?? null,
      next.completedAt ?? null,
      next.updatedAt,
      userId,
    )
    .run();
  return next;
}
