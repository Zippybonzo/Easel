import { timingSafeEqual } from "@/lib/hash";
import { env } from "../cf";

/**
 * Checks a Gmail push delivery from Cloud Pub/Sub. The endpoint carries a shared secret
 * (`?token=`); when GOOGLE_PUBSUB_AUDIENCE is set the Google-signed OIDC token Pub/Sub sends
 * must verify too (RS256 against Google's published keys, issuer, audience and expiry).
 */

type Jwk = JsonWebKey & { kid?: string };
let keys: { at: number; list: Jwk[] } | null = null;

async function googleKeys(): Promise<Jwk[]> {
  if (keys && Date.now() - keys.at < 3_600_000) return keys.list;
  const res = await fetch("https://www.googleapis.com/oauth2/v3/certs");
  if (!res.ok) throw new Error("Couldn’t load Google’s signing keys");
  const body = (await res.json()) as { keys?: Jwk[] };
  keys = { at: Date.now(), list: body.keys ?? [] };
  return keys.list;
}

const fromB64Url = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

export async function verifyGoogleOidc(token: string, audience: string): Promise<boolean> {
  const [h, p, sig] = token.split(".");
  if (!h || !p || !sig) return false;
  try {
    const header = JSON.parse(new TextDecoder().decode(fromB64Url(h))) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== "RS256") return false;
    const jwk = (await googleKeys()).find((k) => k.kid === header.kid);
    if (!jwk) return false;
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const ok = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      fromB64Url(sig),
      new TextEncoder().encode(`${h}.${p}`),
    );
    if (!ok) return false;
    const claims = JSON.parse(new TextDecoder().decode(fromB64Url(p))) as {
      aud?: string;
      iss?: string;
      exp?: number;
    };
    return (
      claims.aud === audience &&
      (claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com") &&
      typeof claims.exp === "number" &&
      claims.exp * 1000 > Date.now()
    );
  } catch {
    return false;
  }
}

/** Whether this request really came from our Pub/Sub subscription. */
export async function verifyPushRequest(request: Request): Promise<boolean> {
  const secret = env().GOOGLE_PUBSUB_TOKEN;
  if (!secret) return false;
  const given = new URL(request.url).searchParams.get("token") ?? "";
  if (!timingSafeEqual(given, secret)) return false;
  const audience = env().GOOGLE_PUBSUB_AUDIENCE;
  if (!audience) return true;
  const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  return verifyGoogleOidc(bearer, audience);
}

/** The notification inside a Pub/Sub push: which mailbox changed. */
export function readPushBody(body: unknown): { emailAddress: string; historyId: string } | null {
  const data = (body as { message?: { data?: string } } | null)?.message?.data;
  if (typeof data !== "string") return null;
  try {
    const decoded = JSON.parse(new TextDecoder().decode(fromB64Url(data))) as {
      emailAddress?: string;
      historyId?: string | number;
    };
    if (!decoded.emailAddress) return null;
    return {
      emailAddress: decoded.emailAddress.toLowerCase(),
      historyId: String(decoded.historyId ?? ""),
    };
  } catch {
    return null;
  }
}
