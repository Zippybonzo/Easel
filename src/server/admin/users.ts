import { badRequest, notFound } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { invalidateUserSessions } from "../auth/session";
import { all, db, first } from "../db/client";
import { userCredentials, users } from "../db/schema";
import { type PlatformAdminContext, auditEntry } from "../tenancy/platform";

export type UserRow = {
  id: string;
  discord_id: string;
  username: string;
  global_name: string | null;
  avatar_url: string | null;
  banned_at: string | null;
  last_seen_at: string | null;
  created_at: string;
};

export async function searchUsers(q: string): Promise<UserRow[]> {
  const term = q.trim();
  const select = `SELECT id, discord_id, username, global_name, avatar_url, banned_at, last_seen_at, created_at FROM users`;
  if (!term) return all<UserRow>(`${select} ORDER BY created_at DESC LIMIT 50`);
  const like = `%${term.replace(/[%_]/g, "")}%`;
  return all<UserRow>(
    `${select} WHERE discord_id = ? OR username LIKE ? OR global_name LIKE ? ORDER BY username LIMIT 50`,
    [term, like, like],
  );
}

export async function getAdminUser(id: string) {
  const user = await first<UserRow & { banned_reason: string | null; email: string | null }>(
    `SELECT id, discord_id, username, global_name, avatar_url, email, banned_at, banned_reason, last_seen_at, created_at
     FROM users WHERE id = ?`,
    [id],
  );
  if (!user) throw notFound();
  const [memberships, sessions] = await Promise.all([
    all<{
      workspace_id: string;
      name: string;
      slug: string;
      workspace_status: string;
      role: string;
      status: string;
    }>(
      `SELECT m.workspace_id, w.name, w.slug, w.status AS workspace_status, m.role, m.status
       FROM workspace_members m JOIN workspace w ON w.id = m.workspace_id
       WHERE m.user_id = ? ORDER BY w.name LIMIT 200`,
      [id],
    ),
    first<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", [id]),
  ]);
  const credential = await first<{ login: string; last_login_at: string | null }>(
    "SELECT login, last_login_at FROM user_credentials WHERE user_id = ?",
    [id],
  );
  return { user, memberships, sessionCount: sessions?.n ?? 0, credential: credential ?? null };
}

export const userActions = ["ban", "unban", "revoke_sessions", "remove_password"] as const;
export type UserAction = (typeof userActions)[number];

export async function changeUser(
  actor: PlatformAdminContext,
  id: string,
  action: UserAction,
  reason: string | undefined,
  ip: string | null,
) {
  const target = await db().query.users.findFirst({ where: eq(users.id, id) });
  if (!target) throw notFound();
  if (id === actor.user.id) throw badRequest("You cannot do this to yourself");
  if (action === "ban") {
    if (!reason) throw badRequest("A reason is required");
    await db().batch([
      db()
        .update(users)
        .set({ bannedAt: nowIso(), bannedReason: reason, updatedAt: nowIso() })
        .where(eq(users.id, id)),
      auditEntry(actor, {
        action: "user.ban",
        targetType: "user",
        targetId: id,
        reason,
        ipHash: ip,
      }),
    ] as [any, ...any[]]);
    await invalidateUserSessions(id);
    return;
  }
  if (action === "unban") {
    await db().batch([
      db()
        .update(users)
        .set({ bannedAt: null, bannedReason: null, updatedAt: nowIso() })
        .where(eq(users.id, id)),
      auditEntry(actor, {
        action: "user.unban",
        targetType: "user",
        targetId: id,
        reason: reason ?? null,
        ipHash: ip,
      }),
    ] as [any, ...any[]]);
    return;
  }
  if (action === "remove_password") {
    await db().batch([
      db().delete(userCredentials).where(eq(userCredentials.userId, id)),
      auditEntry(actor, {
        action: "user.remove_password",
        targetType: "user",
        targetId: id,
        reason: reason ?? null,
        ipHash: ip,
      }),
    ] as [any, ...any[]]);
    await invalidateUserSessions(id);
    return;
  }
  await db().batch([
    auditEntry(actor, {
      action: "user.revoke_sessions",
      targetType: "user",
      targetId: id,
      reason: reason ?? null,
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
  await invalidateUserSessions(id);
}
