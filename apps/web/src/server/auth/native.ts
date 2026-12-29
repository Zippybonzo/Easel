import { openSecret, sealSecret } from "../ai/secrets";

/**
 * Easel Phoenix signs in through the system browser. The app listens on 127.0.0.1, opens
 * /auth/native with the hash of a secret only it knows, and gets a code back on that port once
 * the person agrees. The code is a sealed (AES-GCM, so unforgeable) note of who agreed, and is
 * worth nothing without the secret, so it doesn't matter who else sees the address it is in.
 */
const TTL_MS = 10 * 60 * 1000;
const KIND = "native-sign-in";
/** 32 bytes in unpadded base64url. */
const BASE64URL_32 = /^[A-Za-z0-9_-]{43}$/;

export type NativeRequest = { port: number; challenge: string; state: string };

/** What the app put in the address, or null if it isn't something the app would send. */
export function nativeRequest(params: {
  port?: string;
  challenge?: string;
  state?: string;
}): NativeRequest | null {
  const { port = "", challenge = "", state = "" } = params;
  if (!/^\d{4,5}$/.test(port) || Number(port) < 1024 || Number(port) > 65_535) return null;
  if (!BASE64URL_32.test(challenge) || !BASE64URL_32.test(state)) return null;
  return { port: Number(port), challenge, state };
}

export async function nativeReturnUrl(userId: string, request: NativeRequest): Promise<string> {
  const code = await sealSecret(
    JSON.stringify({
      kind: KIND,
      userId,
      challenge: request.challenge,
      exp: Date.now() + TTL_MS,
    }),
  );
  return `http://127.0.0.1:${request.port}/?${new URLSearchParams({ code, state: request.state })}`;
}

/** Who a code is for. Null when it has expired, was tampered with, or `verifier` isn't its secret. */
export async function redeemNativeCode(code: string, verifier: string): Promise<string | null> {
  if (!BASE64URL_32.test(verifier)) return null;
  const plain = await openSecret(code);
  if (!plain) return null;
  const data = JSON.parse(plain) as Record<string, unknown>;
  if (data.kind !== KIND || typeof data.exp !== "number" || data.exp < Date.now()) return null;
  if (typeof data.userId !== "string" || data.challenge !== (await challengeOf(verifier)))
    return null;
  return data.userId;
}

async function challengeOf(verifier: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
