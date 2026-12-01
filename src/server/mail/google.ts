import { nowIso } from "@/lib/time";
import { Google, decodeIdToken } from "arctic";
import { eq } from "drizzle-orm";
import { openSecret, sealSecret } from "../ai/secrets";
import { env } from "../cf";
import { db } from "../db/client";
import { mailAccounts } from "../db/schema";

/** Google OAuth + a thin Gmail REST client. Tokens are sealed in D1 (ai/secrets.ts). */

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  // Read, send and organise mail. Not permanent deletion.
  "https://www.googleapis.com/auth/gmail.modify",
];

export const googleConfigured = (): boolean =>
  !!env().GOOGLE_CLIENT_ID && !!env().GOOGLE_CLIENT_SECRET;

export function googleClient(origin: string): Google {
  const e = env();
  return new Google(
    e.GOOGLE_CLIENT_ID ?? "",
    e.GOOGLE_CLIENT_SECRET ?? "",
    `${origin.replace(/\/+$/, "")}/api/mail/google/callback`,
  );
}

export function authorizationUrl(origin: string, state: string, verifier: string): URL {
  const url = googleClient(origin).createAuthorizationURL(state, verifier, GOOGLE_SCOPES);
  // Offline + consent: the refresh token is only issued on a consent screen, and reconnecting
  // an account must hand us a fresh one.
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent select_account");
  return url;
}

export type GoogleIdentity = { sub: string; email: string; name: string | null };

export async function exchangeCode(origin: string, code: string, verifier: string) {
  const tokens = await googleClient(origin).validateAuthorizationCode(code, verifier);
  const claims = decodeIdToken(tokens.idToken()) as {
    sub?: string;
    email?: string;
    name?: string;
  };
  if (!claims.sub || !claims.email) throw new Error("Google did not return an email address");
  const identity: GoogleIdentity = {
    sub: claims.sub,
    email: claims.email.toLowerCase(),
    name: claims.name ?? null,
  };
  return {
    identity,
    accessToken: tokens.accessToken(),
    accessExpiresAt: tokens.accessTokenExpiresAt().toISOString(),
    refreshToken: tokens.hasRefreshToken() ? tokens.refreshToken() : null,
  };
}

export class GmailAuthError extends Error {}
export class GmailError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type AccountTokens = {
  id: string;
  refreshToken: string | null;
  accessToken: string | null;
  accessExpiresAt: string | null;
};

const EXPIRY_SLACK_MS = 60_000;

/** A usable access token, refreshing (and saving) it when it is about to lapse. */
export async function accessTokenFor(account: AccountTokens, force = false): Promise<string> {
  if (!force && account.accessToken && account.accessExpiresAt) {
    const left = Date.parse(account.accessExpiresAt) - Date.now();
    if (left > EXPIRY_SLACK_MS) {
      const open = await openSecret(account.accessToken);
      if (open) return open;
    }
  }
  const refresh = await openSecret(account.refreshToken);
  if (!refresh) throw new GmailAuthError("Reconnect this account");
  let tokens: Awaited<ReturnType<Google["refreshAccessToken"]>>;
  try {
    tokens = await googleClient(env().APP_URL).refreshAccessToken(refresh);
  } catch (e) {
    // invalid_grant: the member revoked access, or the token was unused for six months.
    throw new GmailAuthError(e instanceof Error ? e.message : "Reconnect this account");
  }
  const access = tokens.accessToken();
  const expires = tokens.accessTokenExpiresAt().toISOString();
  account.accessToken = await sealSecret(access);
  account.accessExpiresAt = expires;
  await db()
    .update(mailAccounts)
    .set({ accessToken: account.accessToken, accessExpiresAt: expires, updatedAt: nowIso() })
    .where(eq(mailAccounts.id, account.id));
  return access;
}

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

export async function gmail<T = any>(
  account: AccountTokens,
  path: string,
  init: { method?: string; json?: unknown } = {},
): Promise<T> {
  const call = async (token: string) =>
    fetch(`${API}${path}`, {
      method: init.method ?? "GET",
      headers: {
        authorization: `Bearer ${token}`,
        ...(init.json !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
    });
  let res = await call(await accessTokenFor(account));
  if (res.status === 401) res = await call(await accessTokenFor(account, true));
  if (res.status === 401) throw new GmailAuthError("Reconnect this account");
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let message = body.slice(0, 200);
    try {
      message = JSON.parse(body)?.error?.message ?? message;
    } catch {}
    throw new GmailError(res.status, message || `Gmail returned ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Revokes the grant at Google. Best effort: disconnecting must work even if Google is down. */
export async function revokeGrant(account: AccountTokens): Promise<void> {
  const token = (await openSecret(account.refreshToken)) ?? (await openSecret(account.accessToken));
  if (!token) return;
  try {
    await googleClient(env().APP_URL).revokeToken(token);
  } catch {}
}

// ── Message parsing ─────────────────────────────────────────────────────────

export type GmailPart = {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; size?: number; attachmentId?: string };
  parts?: GmailPart[];
};

export type GmailMessage = {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: GmailPart;
};

export type GmailThread = { id: string; historyId?: string; messages?: GmailMessage[] };

export const decodeBase64Url = (data: string): string => {
  const bin = atob(data.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

export const header = (part: GmailPart | undefined, name: string): string | null => {
  const found = part?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase());
  return found?.value ?? null;
};

export type ParsedBody = {
  text: string | null;
  html: string | null;
  attachments: {
    filename: string;
    type: string;
    size: number;
    inline: boolean;
    contentId: string | null;
    ref: string;
  }[];
};

export function parseBody(root: GmailPart | undefined): ParsedBody {
  const out: ParsedBody = { text: null, html: null, attachments: [] };
  const walk = (part: GmailPart) => {
    const type = (part.mimeType ?? "").toLowerCase();
    if (part.filename && part.body?.attachmentId) {
      const cid = header(part, "Content-ID")?.replace(/^<|>$/g, "") ?? null;
      out.attachments.push({
        filename: part.filename,
        type: type || "application/octet-stream",
        size: part.body.size ?? 0,
        inline: /^inline/i.test(header(part, "Content-Disposition") ?? "") && !!cid,
        contentId: cid,
        ref: part.body.attachmentId,
      });
    } else if (part.body?.data && type === "text/plain" && out.text === null) {
      out.text = decodeBase64Url(part.body.data);
    } else if (part.body?.data && type === "text/html" && out.html === null) {
      out.html = decodeBase64Url(part.body.data);
    }
    for (const child of part.parts ?? []) walk(child);
  };
  if (root) walk(root);
  return out;
}
