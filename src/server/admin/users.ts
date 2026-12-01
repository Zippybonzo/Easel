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
  workspace_count?: number;
};

export const userFilters = ["all", "banned", "no_workspace"] as const;
export type UserFilter = (typeof userFilters)[number];

export async function searchUsers(q: string, filter: UserFilter = "all"): Promise<UserRow[]> {
  const term = q.trim();
  const where: string[] = [];
  const params: unknown[] = [];
  if (term) {
    const like = `%${term.replace(/[%_]/g, "")}%`;
    where.push("(u.discord_id = ? OR u.username LIKE ? OR u.global_name LIKE ? OR u.email LIKE ?)");
    params.push(term, like, like, like);
  }
  if (filter === "banned") where.push("u.banned_at IS NOT NULL");
  if (filter === "no_workspace")
    where.push(
      "NOT EXISTS (SELECT 1 FROM workspace_members m WHERE m.user_id = u.id AND m.status = 'active')",
    );
  return all<UserRow>(
    `SELECT u.id, u.discord_id, u.username, u.global_name, u.avatar_url, u.banned_at, u.last_seen_at,
            u.created_at,
            (SELECT COUNT(*) FROM workspace_members m WHERE m.user_id = u.id AND m.status = 'active') AS workspace_count
     FROM users u ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY ${term ? "u.username" : "u.created_at DESC"} LIMIT 100`,
    params,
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
  const requests = await all<{
    id: string;
    requested_name: string;
    requested_slug: string;
    status: string;
    created_at: string;
    workspace_id: string | null;
  }>(
    `SELECT id, requested_name, requested_slug, status, created_at, workspace_id
     FROM workspace_requests WHERE requested_by = ? ORDER BY created_at DESC LIMIT 20`,
    [id],
  );
  // Mail: their addresses and whether they may release them themselves.
  const mail = await first<{ manage_addresses: number }>(
    "SELECT manage_addresses FROM mail_users WHERE user_id = ?",
    [id],
  ).catch(() => null);
  const mailAddresses = await all<{ id: string; address: string; status: string }>(
    "SELECT id, address, status FROM mail_accounts WHERE user_id = ? AND kind = 'worker' ORDER BY created_at",
    [id],
  ).catch(() => []);
  return {
    user,
    memberships,
    sessionCount: sessions?.n ?? 0,
    credential: credential ?? null,
    requests,
    manageMailAddresses: !!mail?.manage_addresses,
    mailAddresses,
  };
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
