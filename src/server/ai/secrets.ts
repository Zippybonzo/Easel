import { env } from "../cf";

/**
 * Seals the credentials of AI tool connections before they are stored in D1, so a database
 * export or a read-only leak does not hand out working tokens. AES-256-GCM with a key derived
 * from SESSION_SECRET; rotating that secret means reconnecting the tools.
 */

const INFO = new TextEncoder().encode("easel/ai-connection-secret/v1");
let cached: { secret: string; key: CryptoKey } | null = null;

async function key(): Promise<CryptoKey> {
  const secret = env().SESSION_SECRET;
  if (cached?.secret === secret) return cached.key;
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    "HKDF",
    false,
    ["deriveKey"],
  );
  const derived = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(16), info: INFO },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  cached = { secret, key: derived };
  return derived;
}

const toB64 = (bytes: Uint8Array): string => {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
};

const fromB64 = (b64: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

export async function sealSecret(plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await key(),
    new TextEncoder().encode(plain),
  );
  return `v1.${toB64(iv)}.${toB64(new Uint8Array(sealed))}`;
}

/** Null when the value cannot be opened (wrong secret, or tampered with). */
export async function openSecret(sealed: string | null | undefined): Promise<string | null> {
  if (!sealed) return null;
  const [version, iv, data] = sealed.split(".");
  if (version !== "v1" || !iv || !data) return null;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromB64(iv) },
      await key(),
      fromB64(data),
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

/** "••••1a2b" for showing which credential is saved without showing it. */
export const secretHint = (plain: string): string =>
  plain.length <= 4 ? "••••" : `••••${plain.slice(-4)}`;
