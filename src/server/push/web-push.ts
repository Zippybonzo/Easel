/**
 * Web Push without a library: the payload is encrypted for the browser (RFC 8291, aes128gcm)
 * and the request is signed with our VAPID key (RFC 8292), all with WebCrypto. A push costs
 * one ECDH, three HKDFs, one AES-GCM and, at most every few hours per push service, one ECDSA
 * signature (the token is reused while it's valid).
 */

export type PushTarget = { endpoint: string; p256dh: string; auth: string };

/** The push services browsers use. Anything else is refused, so a subscription can't make
 * Easel post to an arbitrary URL. */
const PUSH_HOSTS = [
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
  "web.push.apple.com",
  "api.push.apple.com",
];
const PUSH_HOST_SUFFIXES = [".push.apple.com", ".notify.windows.com", ".push.services.mozilla.com"];

export function pushEndpointAllowed(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const host = url.hostname;
  return PUSH_HOSTS.includes(host) || PUSH_HOST_SUFFIXES.some((s) => host.endsWith(s));
}

const enc = new TextEncoder();

export function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of view) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(value: string): Uint8Array<ArrayBuffer> {
  const s = atob(
    value
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(value.length / 4) * 4, "="),
  );
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const concat = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

async function hkdf(
  salt: Uint8Array<ArrayBuffer>,
  ikm: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  bytes: number,
) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8),
  );
}

/** RFC 8291: the body a push service carries to the browser, readable only by it. */
export async function encryptPayload(
  target: PushTarget,
  payload: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublic = fromB64url(target.p256dh);
  const authSecret = fromB64url(target.auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error("bad subscription keys");
  const ours = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const asPublic = new Uint8Array(
    (await crypto.subtle.exportKey("raw", ours.publicKey)) as ArrayBuffer,
  );
  const theirs = await crypto.subtle.importKey(
    "raw",
    uaPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, ours.privateKey, 256),
  );
  const ikm = await hkdf(
    authSecret,
    shared,
    concat(enc.encode("WebPush: info\0"), uaPublic, asPublic),
    32,
  );
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  // One record: the payload and the "last record" delimiter.
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce },
      key,
      concat(payload, new Uint8Array([2])),
    ),
  );
  const header = new Uint8Array(16 + 4 + 1 + 65);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = 65;
  header.set(asPublic, 21);
  return concat(header, sealed);
}

// ----- VAPID ------------------------------------------------------------------------------------

type Vapid = { key: CryptoKey; publicKey: string };
let vapid: { jwk: string; value: Promise<Vapid> } | null = null;

/** The key pair from the `VAPID_PRIVATE_KEY` secret (a private JWK), and its public half. */
export function loadVapid(jwkText: string): Promise<Vapid> {
  if (vapid?.jwk === jwkText) return vapid.value;
  const value = (async () => {
    const jwk = JSON.parse(jwkText) as JsonWebKey;
    if (!jwk.x || !jwk.y || !jwk.d) throw new Error("VAPID_PRIVATE_KEY is not a private P-256 JWK");
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"],
    );
    const publicKey = b64url(concat(new Uint8Array([4]), fromB64url(jwk.x), fromB64url(jwk.y)));
    return { key, publicKey };
  })();
  vapid = { jwk: jwkText, value };
  return value;
}

/** Tokens by push service origin, reused until an hour before they lapse. */
const tokens = new Map<string, { token: string; until: number }>();
const TOKEN_LIFE_S = 12 * 3600;

async function vapidToken(v: Vapid, audience: string, subject: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const held = tokens.get(audience);
  if (held && held.until > now + 3600) return held.token;
  const header = b64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const exp = now + TOKEN_LIFE_S;
  const claims = b64url(enc.encode(JSON.stringify({ aud: audience, exp, sub: subject })));
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    v.key,
    enc.encode(`${header}.${claims}`),
  );
  const token = `${header}.${claims}.${b64url(signature)}`;
  tokens.set(audience, { token, until: exp });
  return token;
}

/**
 * Sends one push. Answers "gone" when the browser has dropped the subscription (404/410), so the
 * caller can forget it.
 */
export async function sendPush(input: {
  target: PushTarget;
  payload: unknown;
  vapid: Vapid;
  subject: string;
  /** Seconds the push service may hold it for an offline device. */
  ttl?: number;
  /** Replaces an earlier push with the same topic still waiting for the device. */
  topic?: string;
}): Promise<"sent" | "gone" | "failed"> {
  if (!pushEndpointAllowed(input.target.endpoint)) return "gone";
  const body = await encryptPayload(input.target, enc.encode(JSON.stringify(input.payload)));
  const audience = new URL(input.target.endpoint).origin;
  const token = await vapidToken(input.vapid, audience, input.subject);
  const headers: Record<string, string> = {
    authorization: `vapid t=${token}, k=${input.vapid.publicKey}`,
    "content-encoding": "aes128gcm",
    "content-type": "application/octet-stream",
    ttl: String(input.ttl ?? 86400),
    urgency: "high",
  };
  // Topics are up to 32 URL-safe characters.
  if (input.topic) headers.topic = input.topic.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);
  try {
    const res = await fetch(input.target.endpoint, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(8000),
    });
    await res.body?.cancel();
    if (res.status === 404 || res.status === 410) return "gone";
    return res.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}
