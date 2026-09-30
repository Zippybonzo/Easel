import { badRequest, conflict, forbidden } from "@/lib/errors";
import { timingSafeEqual } from "@/lib/hash";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { db } from "../db/client";
import { userCredentials, users } from "../db/schema";
import { rateLimit } from "../rate-limit";

export const PBKDF2_ITERATIONS = 100_000;
export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 256;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_MS = 15 * 60 * 1000;
const LOGIN_PATTERN = /^[a-z0-9._-]{3,32}$/;
const SCHEME = "pbkdf2-sha256";

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (value: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(value), (c) => c.charCodeAt(0));

async function derive(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    256,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, iterations);
  return `${SCHEME}$${iterations}$${toBase64(salt)}$${toBase64(hash)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, rawIterations, rawSalt, rawHash] = stored.split("$");
  const iterations = Number(rawIterations);
  if (scheme !== SCHEME || !rawSalt || !rawHash || !Number.isInteger(iterations)) return false;
  if (iterations < 1 || iterations > PBKDF2_ITERATIONS) return false;
  const hash = await derive(password, fromBase64(rawSalt), iterations);
  return timingSafeEqual(toBase64(hash), rawHash);
}

const DUMMY_HASH = `${SCHEME}$${PBKDF2_ITERATIONS}$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=`;

export function normaliseLogin(value: string): string {
  return value.trim().toLowerCase();
}

export function validateLogin(value: string): string {
  const login = normaliseLogin(value);
  if (!LOGIN_PATTERN.test(login))
    throw badRequest("Usernames are 3–32 characters: letters, numbers, dots, dashes, underscores");
  return login;
}

export function validatePassword(value: string): string {
  if (value.length < MIN_PASSWORD_LENGTH)
    throw badRequest(`Passwords need at least ${MIN_PASSWORD_LENGTH} characters`);
  if (value.length > MAX_PASSWORD_LENGTH) throw badRequest("That password is too long");
  return value;
}

export type CredentialSummary = { login: string; lastLoginAt: string | null } | null;

export async function credentialFor(userId: string): Promise<CredentialSummary> {
  const row = await db().query.userCredentials.findFirst({
    where: eq(userCredentials.userId, userId),
  });
  return row ? { login: row.login, lastLoginAt: row.lastLoginAt } : null;
}

export async function setPassword(input: {
  userId: string;
  login: string;
  password: string;
  currentPassword?: string;
}): Promise<void> {
  const login = validateLogin(input.login);
  const password = validatePassword(input.password);
  const existing = await db().query.userCredentials.findFirst({
    where: eq(userCredentials.userId, input.userId),
  });
  if (existing) {
    const limit = await rateLimit(`pwchange:${input.userId}`, 10, 15 * 60, { durable: true });
    if (!limit.ok) throw forbidden("Too many attempts. Try again later.");
    if (
      !input.currentPassword ||
      !(await verifyPassword(input.currentPassword, existing.passwordHash))
    )
      throw forbidden("Your current password is not correct");
  }
  const taken = await db().query.userCredentials.findFirst({
    where: eq(userCredentials.login, login),
  });
  if (taken && taken.userId !== input.userId) throw conflict("That username is taken");
  const passwordHash = await hashPassword(password);
  const now = nowIso();
  await db()
    .insert(userCredentials)
    .values({ userId: input.userId, login, passwordHash, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: userCredentials.userId,
      set: { login, passwordHash, failedCount: 0, lockedUntil: null, updatedAt: now },
    });
}

export async function removePassword(userId: string): Promise<boolean> {
  const rows = await db()
    .delete(userCredentials)
    .where(eq(userCredentials.userId, userId))
    .returning({ userId: userCredentials.userId });
  return rows.length > 0;
}

export type PasswordAuthResult =
  | { ok: true; userId: string }
  | { ok: false; reason: "invalid" | "locked" | "rate" | "banned" };

export async function authenticatePassword(
  rawLogin: string,
  password: string,
  ipKey: string | null,
  now = Date.now(),
): Promise<PasswordAuthResult> {
  const login = normaliseLogin(rawLogin);
  if (!login || !password || password.length > MAX_PASSWORD_LENGTH)
    return { ok: false, reason: "invalid" };

  const byIp = await rateLimit(`pwlogin:ip:${ipKey ?? "unknown"}`, 20, 15 * 60, { durable: true });
  const byLogin = await rateLimit(`pwlogin:login:${login}`, 10, 15 * 60, { durable: true });
  if (!byIp.ok || !byLogin.ok) return { ok: false, reason: "rate" };

  const row = await db().query.userCredentials.findFirst({
    where: eq(userCredentials.login, login),
  });
  if (!row) {
    await verifyPassword(password, DUMMY_HASH);
    return { ok: false, reason: "invalid" };
  }
  if (row.lockedUntil && new Date(row.lockedUntil).getTime() > now)
    return { ok: false, reason: "locked" };

  const stamp = new Date(now).toISOString();
  if (!(await verifyPassword(password, row.passwordHash))) {
    const failed = row.failedCount + 1;
    const lock = failed >= MAX_FAILED_ATTEMPTS;
    await db()
      .update(userCredentials)
      .set({
        failedCount: lock ? 0 : failed,
        lockedUntil: lock ? new Date(now + LOCKOUT_MS).toISOString() : row.lockedUntil,
        updatedAt: stamp,
      })
      .where(eq(userCredentials.userId, row.userId));
    return { ok: false, reason: lock ? "locked" : "invalid" };
  }

  const user = await db().query.users.findFirst({ where: eq(users.id, row.userId) });
  if (!user) return { ok: false, reason: "invalid" };
  if (user.bannedAt) return { ok: false, reason: "banned" };
  await db()
    .update(userCredentials)
    .set({ failedCount: 0, lockedUntil: null, lastLoginAt: stamp, updatedAt: stamp })
    .where(eq(userCredentials.userId, row.userId));
  return { ok: true, userId: row.userId };
}
