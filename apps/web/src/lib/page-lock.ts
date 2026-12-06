/**
 * True when the page is locked and the patch would change something other than the lock itself.
 * Unlocking, alone or together with other changes, is always allowed: it is the way back in.
 */
export function patchBlockedByLock(locked: unknown, patch: Record<string, unknown>): boolean {
  if (!locked || patch.locked === false) return false;
  return Object.entries(patch).some(([key, value]) => key !== "locked" && value !== undefined);
}
