import { openSecret, sealSecret } from "../ai/secrets";

/**
 * Easel Desktop connects Gmail in the system browser, which has none of the app's cookies. The
 * OAuth `state` is therefore a sealed (AES-GCM, so unforgeable) bundle of who is connecting, the
 * workspace and the PKCE verifier, good for ten minutes.
 */
export type DesktopState = { userId: string; workspaceId: string; verifier: string };

const TTL_MS = 10 * 60 * 1000;

export async function sealDesktopState(state: DesktopState): Promise<string> {
  return sealSecret(JSON.stringify({ ...state, exp: Date.now() + TTL_MS, kind: "gmail-desktop" }));
}

/** Null when `value` isn't a desktop state, or it has expired or been tampered with. */
export async function openDesktopState(value: string | null): Promise<DesktopState | null> {
  if (!value?.startsWith("v1.")) return null;
  const plain = await openSecret(value);
  if (!plain) return null;
  try {
    const data = JSON.parse(plain) as Partial<DesktopState> & { exp?: number; kind?: string };
    if (data.kind !== "gmail-desktop" || !data.exp || data.exp < Date.now()) return null;
    if (!data.userId || !data.workspaceId || !data.verifier) return null;
    return { userId: data.userId, workspaceId: data.workspaceId, verifier: data.verifier };
  } catch {
    return null;
  }
}
