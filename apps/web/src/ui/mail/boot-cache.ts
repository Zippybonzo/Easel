/** The last Mail bootstrap this browser saw, kept so Mail paints before the network answers. */
export const MAIL_BOOT_KEY = "easel:mail-bootstrap";

/** Forgets it. Called on sign-out so the next person on a shared browser never sees it. */
export function clearMailCache(): void {
  try {
    window.localStorage.removeItem(MAIL_BOOT_KEY);
  } catch {
    // Storage blocked: nothing was persisted.
  }
}
