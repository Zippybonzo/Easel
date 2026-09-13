import { unauthorized } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { env, waitUntil } from "../cf";
import { db } from "../db/client";
import { apiTokens, users } from "../db/schema";
import { SESSION_COOKIE, SESSION_REFRESH_MS } from "./constants";
import { type SessionUser, hashToken, readSession, refreshSession } from "./session";

export type AuthContext = {
  user: SessionUser;
  sessionId: string | null;
  scopes: string[] | null;
};

export async function getAuth(): Promise<AuthContext | null> {
  const store = await cookies();
  const sessionId = store.get(SESSION_COOKIE)?.value;
  if (sessionId) {
    const found = await readSession(sessionId);
    if (found) {
      const remaining = new Date(found.session.expiresAt).getTime() - Date.now();
      if (remaining < SESSION_REFRESH_MS * 29) waitUntil(refreshSession(found.session));
      waitUntil(
        db()
          .update(users)
          .set({ lastSeenAt: nowIso() })
          .where(eq(users.id, found.user.id))
          .then(() => undefined),
      );
      return { user: found.user, sessionId, scopes: null };
    }
  }

  const h = await headers();
  const bearer = h.get("authorization");
  if (bearer?.startsWith("Bearer ")) {
    const token = bearer.slice(7).trim();
    const tokenHash = await hashToken(token);
    const row = await db().query.apiTokens.findFirst({ where: eq(apiTokens.tokenHash, tokenHash) });
    if (row && !row.revokedAt) {
      const user = await db().query.users.findFirst({ where: eq(users.id, row.userId) });
      if (user && !user.disabled) {
        waitUntil(
          db()
            .update(apiTokens)
            .set({ lastUsedAt: nowIso() })
            .where(eq(apiTokens.id, row.id))
            .then(() => undefined),
        );
        return {
          sessionId: null,
          scopes: row.scopes,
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
    }
  }

  if (env().E2E_TEST_MODE === "1") {
    const testUser = h.get("x-easel-test-user");
    if (testUser) {
      const user = await db().query.users.findFirst({ where: eq(users.id, testUser) });
      if (user)
        return {
          sessionId: null,
          scopes: null,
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
  }

  return null;
}

export async function requireAuth(): Promise<AuthContext> {
  const auth = await getAuth();
  if (!auth) throw unauthorized();
  return auth;
}

export async function requireUser(): Promise<SessionUser> {
  return (await requireAuth()).user;
}

export function requireScope(auth: AuthContext, scope: "read" | "write"): void {
  if (!auth.scopes) return;
  if (!auth.scopes.includes(scope)) throw new Error(`This token is missing the "${scope}" scope`);
}
