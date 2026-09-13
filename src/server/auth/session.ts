import { hmacHex, sha256Hex } from "@/lib/hash";
import { newId } from "@/lib/ids";
import { nowIso, plusMs } from "@/lib/time";
import { eq, lt } from "drizzle-orm";
import { localDelete, localGet, localSet } from "../cache/local";
import { env } from "../cf";
import { db } from "../db/client";
import { sessions, users } from "../db/schema";
import { SESSION_TTL_MS } from "./constants";

export type SessionUser = {
  id: string;
  discordId: string;
  username: string;
  globalName: string | null;
  avatarUrl: string | null;
  email: string | null;
  role: "owner" | "admin" | "member" | "guest";
  color: string;
  discordRoles: string[];
  disabled: boolean;
};

export type Session = { id: string; userId: string; expiresAt: string };

const kvKey = (id: string) => `sess:${id}`;

/**
 * Sessions are read on virtually every request. KV reads are metered daily, so an
 * isolate-local tier in front of KV absorbs the repeat traffic; the TTL is short
 * enough that a sign-out or a disabled account still takes effect promptly.
 */
const LOCAL_SESSION_TTL_MS = 60_000;

export async function createSession(
  userId: string,
  meta: { ip?: string | null; ua?: string | null },
): Promise<Session> {
  const id = newId();
  const expiresAt = plusMs(SESSION_TTL_MS);
  const ipHash = meta.ip ? await hmacHex(env().SESSION_SECRET, meta.ip) : null;
  const now = nowIso();
  await db()
    .insert(sessions)
    .values({ id, userId, expiresAt, ipHash, ua: meta.ua ?? null, createdAt: now, updatedAt: now });
  await cacheSession({ id, userId, expiresAt });
  return { id, userId, expiresAt };
}

async function cacheSession(session: Session): Promise<void> {
  const user = await db().query.users.findFirst({ where: eq(users.id, session.userId) });
  if (!user) return;
  const payload: { session: Session; user: SessionUser } = {
    session,
    user: {
      id: user.id,
      discordId: user.discordId,
      username: user.username,
      globalName: user.globalName,
      avatarUrl: user.avatarUrl,
      email: user.email,
      role: user.role,
      color: user.color,
      discordRoles: user.discordRolesJson ?? [],
      disabled: !!user.disabled,
    },
  };
  const ttl = Math.max(60, Math.floor((new Date(session.expiresAt).getTime() - Date.now()) / 1000));
  localSet(kvKey(session.id), payload, LOCAL_SESSION_TTL_MS);
  await env().SESSIONS.put(kvKey(session.id), JSON.stringify(payload), { expirationTtl: ttl });
}

export async function readSession(
  sessionId: string,
): Promise<{ session: Session; user: SessionUser } | null> {
  const key = kvKey(sessionId);
  const cached =
    localGet<{ session: Session; user: SessionUser }>(key) ??
    ((await env().SESSIONS.get(key, "json")) as {
      session: Session;
      user: SessionUser;
    } | null);
  if (cached) {
    localSet(key, cached, LOCAL_SESSION_TTL_MS);
    if (new Date(cached.session.expiresAt).getTime() < Date.now()) return null;
    if (cached.user.disabled) return null;
    return cached;
  }
  const row = await db().query.sessions.findFirst({ where: eq(sessions.id, sessionId) });
  if (!row || new Date(row.expiresAt).getTime() < Date.now()) return null;
  const user = await db().query.users.findFirst({ where: eq(users.id, row.userId) });
  if (!user || user.disabled) return null;
  const session = { id: row.id, userId: row.userId, expiresAt: row.expiresAt };
  await cacheSession(session);
  return {
    session,
    user: {
      id: user.id,
      discordId: user.discordId,
      username: user.username,
      globalName: user.globalName,
      avatarUrl: user.avatarUrl,
      email: user.email,
      role: user.role,
      color: user.color,
      discordRoles: user.discordRolesJson ?? [],
      disabled: false,
    },
  };
}

export async function refreshSession(session: Session): Promise<Session> {
  const expiresAt = plusMs(SESSION_TTL_MS);
  const updated = { ...session, expiresAt };
  await db()
    .update(sessions)
    .set({ expiresAt, updatedAt: nowIso() })
    .where(eq(sessions.id, session.id));
  await cacheSession(updated);
  return updated;
}

export async function invalidateSession(sessionId: string): Promise<void> {
  await db().delete(sessions).where(eq(sessions.id, sessionId));
  localDelete(kvKey(sessionId));
  await env().SESSIONS.delete(kvKey(sessionId));
}

export async function invalidateUserSessions(userId: string): Promise<void> {
  const rows = await db().query.sessions.findMany({ where: eq(sessions.userId, userId) });
  await db().delete(sessions).where(eq(sessions.userId, userId));
  await Promise.all(
    rows.map((r) => {
      localDelete(kvKey(r.id));
      return env().SESSIONS.delete(kvKey(r.id));
    }),
  );
}

export async function purgeExpiredSessions(): Promise<number> {
  const expired = await db().query.sessions.findMany({ where: lt(sessions.expiresAt, nowIso()) });
  if (!expired.length) return 0;
  await db().delete(sessions).where(lt(sessions.expiresAt, nowIso()));
  await Promise.all(
    expired.map((r) => {
      localDelete(kvKey(r.id));
      return env().SESSIONS.delete(kvKey(r.id));
    }),
  );
  return expired.length;
}

export async function invalidateSessionCache(userId: string): Promise<void> {
  const rows = await db().query.sessions.findMany({ where: eq(sessions.userId, userId) });
  await Promise.all(
    rows.map((r) => {
      localDelete(kvKey(r.id));
      return env().SESSIONS.delete(kvKey(r.id));
    }),
  );
}

export const hashToken = (token: string) => sha256Hex(token);
