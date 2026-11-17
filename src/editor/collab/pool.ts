import { EaselProvider } from "./provider";

/**
 * Connections opened the moment a link to a page is followed, before the page has arrived, so
 * its stored copy is loading and its sync is under way by the time the editor mounts (which
 * takes it from here instead of starting over). One that no editor claims is closed after a
 * short while. Who is signed in is learnt from the first editor that opens, so nothing is
 * opened before then.
 */

const UNCLAIMED_MS = 15_000;
const pool = new Map<
  string,
  { provider: EaselProvider; userId: string; timer: ReturnType<typeof setTimeout> }
>();
let signedIn: string | null = null;

export function rememberEditorUser(userId: string): void {
  signedIn = userId;
}

export function prewarmProvider(pageId: string): void {
  if (!signedIn || pool.has(pageId) || typeof window === "undefined") return;
  const userId = signedIn;
  const provider = new EaselProvider(pageId, undefined, userId);
  const timer = setTimeout(() => {
    if (pool.get(pageId)?.provider !== provider) return;
    pool.delete(pageId);
    try {
      provider.destroy();
    } catch {}
  }, UNCLAIMED_MS);
  pool.set(pageId, { provider, userId, timer });
}

/** The connection already opened for this page, if any; the caller owns it from now on. */
export function takeProvider(pageId: string, userId: string): EaselProvider | null {
  const entry = pool.get(pageId);
  if (!entry) return null;
  pool.delete(pageId);
  clearTimeout(entry.timer);
  if (entry.userId === userId) return entry.provider;
  try {
    entry.provider.destroy();
  } catch {}
  return null;
}
