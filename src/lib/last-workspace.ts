/** Remembers the last workspace's name so sign-in can say "Sign in to …" from the first paint. */
export const LAST_WORKSPACE_COOKIE = "easel-last-ws";

export function readLastWorkspaceName(raw: string | undefined | null): string | null {
  if (!raw) return null;
  try {
    const name = decodeURIComponent(raw).trim();
    return name && name.length <= 100 ? name : null;
  } catch {
    return null;
  }
}
