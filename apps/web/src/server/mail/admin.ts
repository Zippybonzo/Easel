import { badRequest, notFound } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { all, first, run } from "../db/client";
import { LIKE_ESCAPE, likeContains } from "../db/like";
import { type PlatformAdminContext, auditEntry } from "../tenancy/platform";
import { type AccountRecord, removeAccount } from "./accounts";
import { ensureMailHome } from "./home";
import { publishMail } from "./stream";

/**
 * Platform administration of worker addresses (`@zippee.me`). An address is requested by a
 * member, approved by a platform admin, and from then on it is that person's for good: only
 * a platform admin can release it or hand it to someone else, unless the admin has authorised
 * the member to manage their own addresses.
 */

export type AddressRow = {
  id: string;
  address: string;
  name: string;
  status: "pending" | "active";
  userId: string;
  userName: string | null;
  userEmail: string | null;
  workspaceId: string;
  requestedAt: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  manageAddresses: boolean;
  messageCount: number;
};

export async function listAddresses(status: "pending" | "active" | "all", q?: string) {
  const where: string[] = ["a.kind = 'worker'"];
  const args: unknown[] = [];
  if (status !== "all") {
    where.push("a.status = ?");
    args.push(status);
  }
  if (q?.trim()) {
    where.push(
      `(a.address LIKE ? ${LIKE_ESCAPE} OR u.global_name LIKE ? ${LIKE_ESCAPE} OR u.username LIKE ? ${LIKE_ESCAPE} OR u.email LIKE ? ${LIKE_ESCAPE})`,
    );
    const like = likeContains(q.trim());
    args.push(like, like, like, like);
  }
  const rows = await all<{
    id: string;
    address: string;
    name: string;
    status: string;
    user_id: string;
    user_name: string | null;
    user_email: string | null;
    workspace_id: string;
    requested_at: string | null;
    decided_at: string | null;
    decided_by: string | null;
    manage_addresses: number | null;
    messages: number;
  }>(
    `SELECT a.id, a.address, a.name, a.status, a.user_id, COALESCE(u.global_name, u.username) AS user_name, u.email AS user_email,
            a.workspace_id, a.requested_at, a.decided_at, a.decided_by, mu.manage_addresses,
            (SELECT COUNT(*) FROM mail_messages m WHERE m.account_id = a.id) AS messages
     FROM mail_accounts a
     LEFT JOIN users u ON u.id = a.user_id
     LEFT JOIN mail_users mu ON mu.user_id = a.user_id
     WHERE ${where.join(" AND ")}
     ORDER BY a.status = 'pending' DESC, COALESCE(a.requested_at, a.created_at) DESC LIMIT 200`,
    args,
  );
  const counts = await first<{ pending: number; active: number }>(
    `SELECT SUM(status = 'pending') AS pending, SUM(status = 'active') AS active FROM mail_accounts WHERE kind = 'worker'`,
  );
  return {
    addresses: rows.map(
      (r): AddressRow => ({
        id: r.id,
        address: r.address,
        name: r.name,
        status: r.status === "pending" ? "pending" : "active",
        userId: r.user_id,
        userName: r.user_name,
        userEmail: r.user_email,
        workspaceId: r.workspace_id,
        requestedAt: r.requested_at,
        decidedAt: r.decided_at,
        decidedBy: r.decided_by,
        manageAddresses: !!r.manage_addresses,
        messageCount: r.messages,
      }),
    ),
    counts: { pending: counts?.pending ?? 0, active: counts?.active ?? 0 },
  };
}

async function workerAccount(id: string): Promise<AccountRecord> {
  const { db } = await import("../db/client");
  const row = await db().query.mailAccounts.findFirst({ where: (a, { eq }) => eq(a.id, id) });
  if (!row || row.kind !== "worker") throw notFound("Address not found");
  return row;
}

export async function approveAddress(admin: PlatformAdminContext, id: string): Promise<void> {
  const account = await workerAccount(id);
  if (account.status !== "pending") throw badRequest("That address isn’t waiting for approval");
  const now = nowIso();
  await run(
    "UPDATE mail_accounts SET status = 'active', decided_by = ?, decided_at = ?, last_synced_at = ?, updated_at = ? WHERE id = ?",
    [admin.user.id, now, now, now, id],
  );
  await auditEntry(admin, {
    action: "mail.address_approved",
    targetType: "mail_address",
    targetId: id,
    metadata: { address: account.address, userId: account.userId },
  });
  publishMail(account.workspaceId, account.userId, { kind: "changed" });
}

/** Turns a request down: the row goes, so the member (or someone else) can ask again. */
export async function rejectAddress(
  admin: PlatformAdminContext,
  id: string,
  reason?: string | null,
): Promise<void> {
  const account = await workerAccount(id);
  if (account.status !== "pending") throw badRequest("Only a pending request can be declined");
  await run("DELETE FROM mail_accounts WHERE id = ?", [id]);
  await auditEntry(admin, {
    action: "mail.address_rejected",
    targetType: "mail_address",
    targetId: id,
    reason: reason ?? null,
    metadata: { address: account.address, userId: account.userId },
  });
  publishMail(account.workspaceId, account.userId, { kind: "changed" });
}

/** Releases a granted address: its mail and pages are deleted and the name is free again. */
export async function releaseAddress(
  admin: PlatformAdminContext,
  id: string,
  reason?: string | null,
): Promise<void> {
  const account = await workerAccount(id);
  await removeAccount(account);
  await auditEntry(admin, {
    action: "mail.address_released",
    targetType: "mail_address",
    targetId: id,
    reason: reason ?? null,
    metadata: { address: account.address, userId: account.userId },
  });
  publishMail(account.workspaceId, account.userId, { kind: "changed" });
}

/**
 * Hands an address to another person. Mail already received stays with the old owner (it is
 * theirs); new mail goes to the new owner from now on.
 */
export async function reassignAddress(
  admin: PlatformAdminContext,
  id: string,
  toUserId: string,
): Promise<void> {
  const account = await workerAccount(id);
  const target = await first<{ id: string }>("SELECT id FROM users WHERE id = ?", [toUserId]);
  if (!target) throw notFound("User not found");
  if (toUserId === account.userId) return;
  const home = await ensureMailHome(toUserId, account.workspaceId);
  const now = nowIso();
  // The old owner keeps their copy under a retired, non-receiving record.
  await run(
    "UPDATE mail_accounts SET kind = 'retired', address = address || '#retired-' || ?, status = 'active', updated_at = ? WHERE id = ?",
    [now, now, id],
  );
  const { newId } = await import("@/lib/ids");
  const fresh = newId();
  await run(
    `INSERT INTO mail_accounts (id, workspace_id, user_id, kind, address, name, color, status, requested_at, decided_by, decided_at, last_synced_at, position, created_at, updated_at)
     VALUES (?, ?, ?, 'worker', ?, ?, ?, 'active', ?, ?, ?, ?, 0, ?, ?)`,
    [
      fresh,
      home.workspaceId,
      toUserId,
      account.address,
      account.name,
      account.color,
      now,
      admin.user.id,
      now,
      now,
      now,
      now,
    ],
  );
  await auditEntry(admin, {
    action: "mail.address_reassigned",
    targetType: "mail_address",
    targetId: fresh,
    metadata: { address: account.address, from: account.userId, to: toUserId },
  });
  publishMail(account.workspaceId, account.userId, { kind: "changed" });
  publishMail(home.workspaceId, toUserId, { kind: "changed" });
}

/** The per-user platform authorisation: may this person release their own addresses? */
export async function setManageAddresses(
  admin: PlatformAdminContext,
  userId: string,
  allowed: boolean,
): Promise<void> {
  const target = await first<{ id: string }>("SELECT id FROM users WHERE id = ?", [userId]);
  if (!target) throw notFound("User not found");
  const existing = await first<{ user_id: string }>(
    "SELECT user_id FROM mail_users WHERE user_id = ?",
    [userId],
  );
  if (!existing) {
    const ws = await first<{ workspace_id: string }>(
      "SELECT workspace_id FROM workspace_members WHERE user_id = ? AND status = 'active' LIMIT 1",
      [userId],
    );
    if (!ws) throw badRequest("That person isn’t in any workspace yet");
    await ensureMailHome(userId, ws.workspace_id);
  }
  await run("UPDATE mail_users SET manage_addresses = ?, updated_at = ? WHERE user_id = ?", [
    allowed ? 1 : 0,
    nowIso(),
    userId,
  ]);
  await auditEntry(admin, {
    action: allowed ? "mail.manage_granted" : "mail.manage_revoked",
    targetType: "user",
    targetId: userId,
  });
}
