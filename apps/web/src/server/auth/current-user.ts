import { unauthorized } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { localGet, localSet } from "../cache/local";
import { env, waitUntil } from "../cf";
import { db } from "../db/client";
import { adminInspectSessions, apiTokens, users } from "../db/schema";
import { INSPECT_COOKIE, SESSION_COOKIE, SESSION_REFRESH_MS } from "./constants";
import {
  type Session,
  type SessionUser,
  hashToken,
  readSession,
  refreshSession,
  toSessionUser,
} from "./session";

export type AuthContext = {
  user: SessionUser;
  sessionId: string | null;
  scopes: string[] | null;
  tokenWorkspaceId: string | null;
};

const SEEN_WRITE_INTERVAL_MS = 5 * 60_000;

function touchLastSeen(userId: string): void {
  const key = `seen:${userId}`;
  if (localGet<boolean>(key)) return;
  localSet(key, true, SEEN_WRITE_INTERVAL_MS);
  waitUntil(
    db()
      .update(users)
      .set({ lastSeenAt: nowIso() })
      .where(eq(users.id, userId))
      .then(() => undefined),
  );
}

function refreshOnce(session: Session): void {
  const key = `refresh:${session.id}`;
  if (localGet<boolean>(key)) return;
  localSet(key, true, SEEN_WRITE_INTERVAL_MS);
  waitUntil(refreshSession(session));
}

async function inspectSubject(
  inspectId: string,
  actor: SessionUser,
  sessionId: string,
): Promise<SessionUser | null> {
  const row = await db().query.adminInspectSessions.findFirst({
    where: eq(adminInspectSessions.id, inspectId),
  });
  if (!row || row.endedAt || row.actorUserId !== actor.id || row.actorSessionId !== sessionId)
    return null;
  if (new Date(row.expiresAt).getTime() <= Date.now()) return null;
  const { platformAdminKind } = await import("../tenancy/platform");
  if (!(await platformAdminKind(actor))) return null;
  const subject = await db().query.users.findFirst({ where: eq(users.id, row.subjectUserId) });
  if (!subject) return null;
  return {
    ...toSessionUser(subject),
    inspect: {
      sessionId: row.id,
      actorUserId: actor.id,
      workspaceId: row.workspaceId,
      expiresAt: row.expiresAt,
    },
  };
}

export const getAuth = cache(async (): Promise<AuthContext | null> => {
  const store = await cookies();
  const sessionId = store.get(SESSION_COOKIE)?.value;
  if (sessionId) {
    const found = await readSession(sessionId);
    if (found) {
      const remaining = new Date(found.session.expiresAt).getTime() - Date.now();
      if (remaining < SESSION_REFRESH_MS * 29) refreshOnce(found.session);
      touchLastSeen(found.user.id);
      const inspectId = store.get(INSPECT_COOKIE)?.value;
      if (inspectId) {
        const subject = await inspectSubject(inspectId, found.user, sessionId);
        if (subject) return { user: subject, sessionId, scopes: ["read"], tokenWorkspaceId: null };
      }
      return { user: found.user, sessionId, scopes: null, tokenWorkspaceId: null };
    }
  }

  const h = await headers();
  const bearer = h.get("authorization");
  if (bearer?.startsWith("Bearer ")) {
    const token = bearer.slice(7).trim();
    const tokenHash = await hashToken(token);
    const row = await db().query.apiTokens.findFirst({ where: eq(apiTokens.tokenHash, tokenHash) });
    if (row && !row.revokedAt && row.workspaceId) {
      const user = await db().query.users.findFirst({ where: eq(users.id, row.userId) });
      if (user && !user.bannedAt) {
        const key = `tok:${row.id}`;
        if (!localGet<boolean>(key)) {
          localSet(key, true, SEEN_WRITE_INTERVAL_MS);
          waitUntil(
            db()
              .update(apiTokens)
              .set({ lastUsedAt: nowIso() })
              .where(eq(apiTokens.id, row.id))
              .then(() => undefined),
          );
        }
        return {
          sessionId: null,
          scopes: row.scopes,
          tokenWorkspaceId: row.workspaceId,
          user: { ...toSessionUser(user), tokenWorkspaceId: row.workspaceId },
        };
      }
    }
  }

  if (env().E2E_TEST_MODE === "1") {
    const testUser = h.get("x-easel-test-user");
    if (testUser) {
      const user = await db().query.users.findFirst({ where: eq(users.id, testUser) });
      if (user && !user.bannedAt)
        return { sessionId: null, scopes: null, tokenWorkspaceId: null, user: toSessionUser(user) };
    }
  }

  return null;
});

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
