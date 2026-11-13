import { badRequest, forbidden, notFound, rateLimited } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { DAY, nowIso, plusMs } from "@/lib/time";
import { sendDiscordDm } from "../auth/discord";
import { type SessionUser, hashToken } from "../auth/session";
import { env, waitUntil } from "../cf";
import { all, first, raw } from "../db/client";
import { mirrorLegacy } from "../db/queries/workspace";
import type { MembershipStatusReason } from "../db/schema";
import {
  bumpPermissionVersion,
  filterVisiblePageIds,
  requirePermission,
  resolvePagePermission,
} from "../permissions";
import { rank } from "../permissions/types";
import { enqueue } from "../queue/producer";
import { requireCanInviteGuests } from "../workspace-policy";
import { type WorkspaceContext, requireWorkspaceContext } from "./context";
import { getQuotas, getWorkspaceById, invalidateMembership } from "./workspaces";

export type InviteRole = "view" | "comment" | "edit";

export type InviteFailure =
  | "not_found"
  | "revoked"
  | "expired"
  | "used"
  | "wrong_account"
  | "paused"
  | "workspace_full"
  | "membership_inactive";

export type AcceptResult = { ok: true; pageId: string } | { ok: false; reason: InviteFailure };

const rankSql = (column: string) =>
  `CASE ${column} WHEN 'full' THEN 4 WHEN 'edit' THEN 3 WHEN 'comment' THEN 2 ELSE 1 END`;

export const newToken = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export const inviteLink = (token: string): string => `${env().APP_URL}/invite/${token}`;

export async function requireInviteManager(pageId: string): Promise<WorkspaceContext> {
  const page = await first<{ workspace_id: string | null }>(
    "SELECT workspace_id FROM pages WHERE id = ?",
    [pageId],
  );
  if (!page?.workspace_id) throw notFound("Page not found");
  const ctx = await requireWorkspaceContext({ workspaceId: page.workspace_id });
  await requirePermission(ctx.user, pageId, "full");
  if (ctx.role === "guest") throw forbidden("Guests cannot invite other guests");
  return ctx;
}

export type CreateInviteInput = {
  role: InviteRole;
  maxUses: number;
  expiresInDays: number;
  targetDiscordId?: string | null;
};

export async function createInvite(
  ctx: WorkspaceContext,
  pageId: string,
  input: CreateInviteInput,
) {
  requireCanInviteGuests(ctx.workspace.settingsJson, ctx.role);
  const quotas = await getQuotas(ctx.workspace.id);
  const dayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
  const today = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM workspace_invites WHERE workspace_id = ? AND created_at >= ?",
    [ctx.workspace.id, dayStart],
  );
  if ((today?.n ?? 0) >= quotas.guestInvitesPerDay)
    throw rateLimited("This workspace has reached today's limit for guest invites");

  const token = newToken();
  const id = newId();
  const now = nowIso();
  const expiresAt = plusMs(input.expiresInDays * DAY);
  await raw()
    .prepare(
      `INSERT INTO workspace_invites (id, workspace_id, page_id, role, token_hash, target_discord_id, created_by, max_uses, uses, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    )
    .bind(
      id,
      ctx.workspace.id,
      pageId,
      input.role,
      await hashToken(token),
      input.targetDiscordId || null,
      ctx.user.id,
      input.maxUses,
      expiresAt,
      now,
    )
    .run();

  const link = inviteLink(token);
  if (input.targetDiscordId && env().DISCORD_BOT_TOKEN) {
    const inviter = ctx.user.globalName || ctx.user.username;
    waitUntil(
      sendDiscordDm(
        input.targetDiscordId,
        `${inviter} invited you to collaborate in the ${ctx.workspace.name} workspace on Easel: ${link}`,
      ).catch(() => false),
    );
  }
  return {
    invite: {
      id,
      role: input.role,
      maxUses: input.maxUses,
      uses: 0,
      expiresAt,
      targetDiscordId: input.targetDiscordId || null,
      createdAt: now,
    },
    link,
  };
}

export async function listInvites(workspaceId: string, pageId: string) {
  const rows = await all<any>(
    `SELECT i.id, i.role, i.target_discord_id, i.max_uses, i.uses, i.expires_at, i.created_at,
       COALESCE(u.global_name, u.username) AS created_by_name
     FROM workspace_invites i LEFT JOIN users u ON u.id = i.created_by
     WHERE i.workspace_id = ? AND i.page_id = ? AND i.revoked_at IS NULL
       AND i.uses < i.max_uses AND i.expires_at > ?
     ORDER BY i.created_at DESC`,
    [workspaceId, pageId, nowIso()],
  );
  return rows.map((r) => ({
    id: r.id as string,
    role: r.role as InviteRole,
    targetDiscordId: (r.target_discord_id as string | null) ?? null,
    maxUses: r.max_uses as number,
    uses: r.uses as number,
    expiresAt: r.expires_at as string,
    createdAt: r.created_at as string,
    createdByName: (r.created_by_name as string | null) ?? null,
  }));
}

export async function revokeInvite(workspaceId: string, pageId: string, inviteId: string) {
  const res = await raw()
    .prepare(
      "UPDATE workspace_invites SET revoked_at = ? WHERE id = ? AND workspace_id = ? AND page_id = ? AND revoked_at IS NULL",
    )
    .bind(nowIso(), inviteId, workspaceId, pageId)
    .run();
  if (!res.meta.changes) throw notFound("Invite not found");
}

type InviteRow = {
  id: string;
  workspace_id: string;
  page_id: string;
  role: InviteRole;
  target_discord_id: string | null;
  created_by: string;
  max_uses: number;
  uses: number;
  expires_at: string;
  revoked_at: string | null;
};

function inviteProblem(invite: InviteRow, now: string): InviteFailure | null {
  if (invite.revoked_at) return "revoked";
  if (invite.expires_at <= now) return "expired";
  if (invite.uses >= invite.max_uses) return "used";
  return null;
}

export async function acceptInvite(user: SessionUser, token: string): Promise<AcceptResult> {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return { ok: false, reason: "not_found" };
  const now = nowIso();
  const invite = await first<InviteRow>("SELECT * FROM workspace_invites WHERE token_hash = ?", [
    await hashToken(token),
  ]);
  if (!invite) return { ok: false, reason: "not_found" };
  const problem = inviteProblem(invite, now);
  if (problem) return { ok: false, reason: problem };
  if (invite.target_discord_id && invite.target_discord_id !== user.discordId)
    return { ok: false, reason: "wrong_account" };

  const ws = await getWorkspaceById(invite.workspace_id);
  if (!ws || ws.status === "deleted") return { ok: false, reason: "not_found" };
  if (ws.status !== "active") return { ok: false, reason: "paused" };
  const page = await first<{ id: string; archived: number }>(
    "SELECT id, archived FROM pages WHERE id = ? AND workspace_id = ?",
    [invite.page_id, ws.id],
  );
  if (!page || page.archived) return { ok: false, reason: "not_found" };

  const existing = await first<{
    role: string;
    status: string;
    source: string;
    status_reason: string | null;
  }>(
    "SELECT role, status, source, status_reason FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
    [ws.id, user.id],
  );
  const quotas = await getQuotas(ws.id);

  let create = false;
  let revive = false;
  let needsShare = true;
  if (!existing) create = true;
  else if (existing.status !== "active") {
    const rejoinable =
      existing.status === "removed" &&
      existing.source === "invite" &&
      existing.status_reason === "left_workspace";
    if (!rejoinable) return { ok: false, reason: "membership_inactive" };
    revive = true;
  } else if (existing.role !== "guest") {
    const level = await resolvePagePermission(user, invite.page_id);
    needsShare = rank(level) < rank(invite.role);
  }

  const valid =
    "EXISTS (SELECT 1 FROM workspace_invites WHERE id = ? AND revoked_at IS NULL AND uses < max_uses AND expires_at > ?)";
  const active =
    "EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = ? AND user_id = ? AND status = 'active')";
  const guestRoom =
    "(SELECT COUNT(*) FROM workspace_members WHERE workspace_id = ? AND role = 'guest' AND status = 'active') < ?";
  const d = raw();
  const statements: D1PreparedStatement[] = [];

  if (create)
    statements.push(
      d
        .prepare(
          `INSERT INTO workspace_members (workspace_id, user_id, role, role_source, status, status_changed_at, source, discord_roles_json, invited_by, joined_at, created_at, updated_at)
           SELECT ?, ?, 'guest', 'invite', 'active', ?, 'invite', '[]', ?, ?, ?, ?
           WHERE ${valid} AND ${guestRoom}`,
        )
        .bind(
          ws.id,
          user.id,
          now,
          invite.created_by,
          now,
          now,
          now,
          invite.id,
          now,
          ws.id,
          quotas.maxGuests,
        ),
    );
  if (revive)
    statements.push(
      d
        .prepare(
          `UPDATE workspace_members SET status = 'active', status_reason = NULL, role = 'guest', role_source = 'invite',
             source = 'invite', invited_by = ?, status_changed_at = ?, status_changed_by = NULL, updated_at = ?
           WHERE workspace_id = ? AND user_id = ? AND status = 'removed' AND ${valid} AND ${guestRoom}`,
        )
        .bind(invite.created_by, now, now, ws.id, user.id, invite.id, now, ws.id, quotas.maxGuests),
    );
  if (needsShare)
    statements.push(
      d
        .prepare(
          `INSERT INTO page_shares (page_id, subject_type, subject_id, role, inherited, source_page_id, created_at, updated_at)
           SELECT ?, 'user', ?, ?, 0, ?, ?, ?
           WHERE ${valid} AND ${active}
           ON CONFLICT (page_id, subject_type, subject_id) DO UPDATE SET
             role = CASE WHEN ${rankSql("excluded.role")} > ${rankSql("page_shares.role")} THEN excluded.role ELSE page_shares.role END,
             inherited = 0, source_page_id = excluded.source_page_id, updated_at = excluded.updated_at`,
        )
        .bind(
          invite.page_id,
          user.id,
          invite.role,
          invite.page_id,
          now,
          now,
          invite.id,
          now,
          ws.id,
          user.id,
        ),
    );
  statements.push(
    d
      .prepare(
        `UPDATE workspace_invites SET uses = uses + 1, last_used_by = ?, last_used_at = ?
         WHERE id = ? AND revoked_at IS NULL AND uses < max_uses AND expires_at > ? AND ${active}`,
      )
      .bind(user.id, now, invite.id, now, ws.id, user.id),
  );

  const results = await d.batch(statements);
  const claimed = results[results.length - 1]?.meta.changes === 1;
  invalidateMembership(ws.id, user.id);
  await bumpPermissionVersion(user.id);
  if (!claimed) {
    const fresh = await first<InviteRow>("SELECT * FROM workspace_invites WHERE id = ?", [
      invite.id,
    ]);
    const why = fresh ? inviteProblem(fresh, nowIso()) : "not_found";
    return { ok: false, reason: why ?? "workspace_full" };
  }
  if (needsShare) await enqueue({ type: "materialise_shares", pageId: invite.page_id });
  return { ok: true, pageId: invite.page_id };
}

export async function removeMemberAndShares(
  workspaceId: string,
  userId: string,
  options: { actorId: string; reason: MembershipStatusReason; dropShares: boolean },
): Promise<void> {
  const now = nowIso();
  const d = raw();
  const statements = [
    d
      .prepare(
        `UPDATE workspace_members SET status = 'removed', status_reason = ?, status_changed_at = ?,
           status_changed_by = ?, updated_at = ? WHERE workspace_id = ? AND user_id = ?`,
      )
      .bind(options.reason, now, options.actorId, now, workspaceId, userId),
  ];
  if (options.dropShares)
    statements.push(
      d
        .prepare(
          `DELETE FROM page_shares WHERE subject_type = 'user' AND subject_id = ?
             AND page_id IN (SELECT id FROM pages WHERE workspace_id = ?)`,
        )
        .bind(userId, workspaceId),
    );
  await d.batch(statements);
  invalidateMembership(workspaceId, userId);
  await bumpPermissionVersion(userId);
  await mirrorLegacy(workspaceId, userId);
}

export async function removeGuest(workspaceId: string, userId: string, actorId: string) {
  const target = await first<{ role: string }>(
    "SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
    [workspaceId, userId],
  );
  if (!target) throw notFound("Member not found");
  if (target.role !== "guest") throw badRequest("That person is not a guest");
  await removeMemberAndShares(workspaceId, userId, {
    actorId,
    reason: "removed_by_admin",
    dropShares: true,
  });
}

export type GuestRow = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  joinedAt: string;
  lastActiveAt: string | null;
  invitedByName: string | null;
  pages: { id: string; title: string; role: string }[];
};

export async function listGuests(workspaceId: string, viewer: SessionUser): Promise<GuestRow[]> {
  const [members, shares] = await Promise.all([
    all<any>(
      `SELECT m.user_id, m.joined_at, m.last_active_at, u.username, u.global_name, u.avatar_url,
         COALESCE(i.global_name, i.username) AS invited_by_name
       FROM workspace_members m JOIN users u ON u.id = m.user_id
       LEFT JOIN users i ON i.id = m.invited_by
       WHERE m.workspace_id = ? AND m.role = 'guest' AND m.status = 'active'
       ORDER BY m.joined_at DESC`,
      [workspaceId],
    ),
    all<any>(
      `SELECT s.subject_id AS user_id, p.id AS page_id, p.title, s.role
       FROM workspace_members m
       JOIN page_shares s ON s.subject_type = 'user' AND s.subject_id = m.user_id AND s.inherited = 0
       JOIN pages p ON p.id = s.page_id AND p.workspace_id = m.workspace_id AND p.archived = 0
       WHERE m.workspace_id = ? AND m.role = 'guest' AND m.status = 'active'
       ORDER BY p.title`,
      [workspaceId],
    ),
  ]);
  // A page the viewer can't open (someone's private page shared with a guest) stays unlisted,
  // owners and admins included.
  const visible = await filterVisiblePageIds(viewer, [...new Set(shares.map((s) => s.page_id))]);
  const byUser = new Map<string, GuestRow["pages"]>();
  for (const s of shares) {
    if (!visible.has(s.page_id)) continue;
    const list = byUser.get(s.user_id) ?? [];
    list.push({ id: s.page_id, title: s.title || "Untitled", role: s.role });
    byUser.set(s.user_id, list);
  }
  return members.map((m) => ({
    id: m.user_id,
    name: m.global_name || m.username,
    username: m.username,
    avatarUrl: m.avatar_url ?? null,
    joinedAt: m.joined_at,
    lastActiveAt: m.last_active_at ?? null,
    invitedByName: m.invited_by_name ?? null,
    pages: byUser.get(m.user_id) ?? [],
  }));
}

export async function seatUsage(workspaceId: string) {
  const [counts, quotas] = await Promise.all([
    first<{ members: number | null; guests: number | null }>(
      `SELECT SUM(CASE WHEN role <> 'guest' THEN 1 ELSE 0 END) AS members,
         SUM(CASE WHEN role = 'guest' THEN 1 ELSE 0 END) AS guests
       FROM workspace_members WHERE workspace_id = ? AND status = 'active'`,
      [workspaceId],
    ),
    getQuotas(workspaceId),
  ]);
  return {
    members: counts?.members ?? 0,
    guests: counts?.guests ?? 0,
    maxMembers: quotas.maxMembers,
    maxGuests: quotas.maxGuests,
  };
}
