import { colorForUser } from "@/lib/colors";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { DAY, nowIso, plusMs } from "@/lib/time";
import { hashPassword, validateLogin, validatePassword } from "../auth/password";
import { all, first, raw } from "../db/client";
import { recordActivity } from "../db/queries/activity";
import { bumpPermissionVersion } from "../permissions";
import { rateLimit } from "../rate-limit";
import { policyOf } from "../workspace-policy";
import type { WorkspaceContext } from "./context";
import { joinDefaultTeamspaces } from "./default-teamspaces";
import { newToken } from "./invites";
import {
  type WorkspaceRecord,
  getQuotas,
  getWorkspaceById,
  invalidateMembership,
  invalidateUserWorkspaces,
  invalidateWorkspace,
} from "./workspaces";

export type JoinLinkFailure =
  | "not_found"
  | "revoked"
  | "expired"
  | "used"
  | "paused"
  | "workspace_full"
  | "membership_inactive";

export type JoinLinkRow = {
  id: string;
  workspace_id: string;
  token: string;
  created_by: string;
  max_uses: number | null;
  uses: number;
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at: string;
};

export type JoinLinkSummary = {
  id: string;
  path: string;
  createdBy: { id: string; name: string } | null;
  maxUses: number | null;
  uses: number;
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
};

export type JoinTarget = { link: JoinLinkRow; workspace: WorkspaceRecord };

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,80}$/;
const MAX_ACTIVE_LINKS = 20;
const NAME_MAX = 64;

export const joinPath = (token: string): string => `/join/${token}`;

const VALID_LINK = `EXISTS (SELECT 1 FROM workspace_join_links WHERE id = ? AND revoked_at IS NULL
  AND (max_uses IS NULL OR uses < max_uses) AND (expires_at IS NULL OR expires_at > ?))`;
const SEAT_ROOM = `(SELECT COUNT(*) FROM workspace_members WHERE workspace_id = ? AND role <> 'guest'
  AND status = 'active') < ?`;
const ACTIVE_MEMBER = `EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = ? AND user_id = ?
  AND status = 'active' AND role <> 'guest')`;

export function joinLinkProblem(link: JoinLinkRow, now: string): JoinLinkFailure | null {
  if (link.revoked_at) return "revoked";
  if (link.expires_at && link.expires_at <= now) return "expired";
  if (link.max_uses !== null && link.uses >= link.max_uses) return "used";
  return null;
}

export async function findJoinTarget(
  token: string,
): Promise<{ ok: true; target: JoinTarget } | { ok: false; reason: JoinLinkFailure }> {
  if (!TOKEN_PATTERN.test(token)) return { ok: false, reason: "not_found" };
  const link = await first<JoinLinkRow>("SELECT * FROM workspace_join_links WHERE token = ?", [
    token,
  ]);
  if (!link) return { ok: false, reason: "not_found" };
  const problem = joinLinkProblem(link, nowIso());
  if (problem) return { ok: false, reason: problem };
  const workspace = await getWorkspaceById(link.workspace_id);
  if (!workspace || workspace.status === "deleted") return { ok: false, reason: "not_found" };
  if (workspace.status !== "active") return { ok: false, reason: "paused" };
  if (!policyOf(workspace.settingsJson).allowJoinLinks) return { ok: false, reason: "not_found" };
  return { ok: true, target: { link, workspace } };
}

export async function listJoinLinks(workspaceId: string): Promise<JoinLinkSummary[]> {
  const rows = await all<
    JoinLinkRow & { creator_name: string | null; creator_username: string | null }
  >(
    `SELECT l.*, u.global_name AS creator_name, u.username AS creator_username
     FROM workspace_join_links l LEFT JOIN users u ON u.id = l.created_by
     WHERE l.workspace_id = ? AND l.revoked_at IS NULL
     ORDER BY l.created_at DESC`,
    [workspaceId],
  );
  const now = nowIso();
  return rows
    .filter((row) => !joinLinkProblem(row, now))
    .map((row) => ({
      id: row.id,
      path: joinPath(row.token),
      createdBy: row.creator_username
        ? { id: row.created_by, name: row.creator_name || row.creator_username }
        : null,
      maxUses: row.max_uses,
      uses: row.uses,
      expiresAt: row.expires_at,
      lastUsedAt: row.last_used_at,
      createdAt: row.created_at,
    }));
}

export async function createJoinLink(
  ctx: WorkspaceContext,
  input: { expiresInDays: number | null; maxUses: number | null },
): Promise<JoinLinkSummary> {
  if (!policyOf(ctx.workspace.settingsJson).allowJoinLinks)
    throw forbidden("Invite links are turned off in this workspace");
  const limit = await rateLimit(`joinlink:create:${ctx.workspace.id}`, 30, 3600, {
    durable: true,
  });
  if (!limit.ok) throw badRequest("Too many invite links created recently. Try again later.");
  const active = await listJoinLinks(ctx.workspace.id);
  if (active.length >= MAX_ACTIVE_LINKS)
    throw badRequest(`A workspace can have up to ${MAX_ACTIVE_LINKS} active invite links`);
  const now = nowIso();
  const row: JoinLinkRow = {
    id: newId(),
    workspace_id: ctx.workspace.id,
    token: newToken(),
    created_by: ctx.user.id,
    max_uses: input.maxUses,
    uses: 0,
    expires_at: input.expiresInDays ? plusMs(input.expiresInDays * DAY) : null,
    revoked_at: null,
    last_used_at: null,
    created_at: now,
  };
  await raw()
    .prepare(
      `INSERT INTO workspace_join_links (id, workspace_id, token, created_by, max_uses, uses, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
    )
    .bind(row.id, row.workspace_id, row.token, row.created_by, row.max_uses, row.expires_at, now)
    .run();
  await recordActivity({
    actorId: ctx.user.id,
    workspaceId: ctx.workspace.id,
    kind: "member.invite_link_created",
    payload: { linkId: row.id, maxUses: row.max_uses, expiresAt: row.expires_at },
  });
  return {
    id: row.id,
    path: joinPath(row.token),
    createdBy: { id: ctx.user.id, name: ctx.user.globalName || ctx.user.username },
    maxUses: row.max_uses,
    uses: 0,
    expiresAt: row.expires_at,
    lastUsedAt: null,
    createdAt: now,
  };
}

export async function revokeJoinLink(ctx: WorkspaceContext, id: string): Promise<void> {
  const result = await raw()
    .prepare(
      "UPDATE workspace_join_links SET revoked_at = ? WHERE id = ? AND workspace_id = ? AND revoked_at IS NULL",
    )
    .bind(nowIso(), id, ctx.workspace.id)
    .run();
  if (!result.meta.changes) throw notFound("Invite link not found");
  await recordActivity({
    actorId: ctx.user.id,
    workspaceId: ctx.workspace.id,
    kind: "member.invite_link_revoked",
    payload: { linkId: id },
  });
}

type ExistingMembership = { role: string; status: string; status_reason: string | null };

export async function claimJoinLink(
  userId: string,
  target: JoinTarget,
): Promise<{ ok: true } | { ok: false; reason: JoinLinkFailure }> {
  const { link, workspace: ws } = target;
  const existing = await first<ExistingMembership>(
    "SELECT role, status, status_reason FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
    [ws.id, userId],
  );
  if (existing?.status === "active" && existing.role !== "guest") return { ok: true };
  if (
    existing &&
    existing.status !== "active" &&
    !(existing.status === "removed" && existing.status_reason === "left_workspace")
  )
    return { ok: false, reason: "membership_inactive" };

  const now = nowIso();
  const quotas = await getQuotas(ws.id);
  const d = raw();
  const statements: D1PreparedStatement[] = [];
  if (!existing)
    statements.push(
      d
        .prepare(
          `INSERT INTO workspace_members (workspace_id, user_id, role, role_source, status, status_changed_at, source, discord_roles_json, invited_by, joined_at, created_at, updated_at)
           SELECT ?, ?, 'member', 'manual', 'active', ?, 'link', '[]', ?, ?, ?, ?
           WHERE ${VALID_LINK} AND ${SEAT_ROOM}`,
        )
        .bind(
          ws.id,
          userId,
          now,
          link.created_by,
          now,
          now,
          now,
          link.id,
          now,
          ws.id,
          quotas.maxMembers,
        ),
    );
  else
    statements.push(
      d
        .prepare(
          `UPDATE workspace_members SET role = 'member', role_source = 'manual', status = 'active', status_reason = NULL,
             source = 'link', invited_by = ?, status_changed_at = ?, status_changed_by = NULL, updated_at = ?
           WHERE workspace_id = ? AND user_id = ? AND (role = 'guest' OR status = 'removed')
             AND ${VALID_LINK} AND ${SEAT_ROOM}`,
        )
        .bind(link.created_by, now, now, ws.id, userId, link.id, now, ws.id, quotas.maxMembers),
    );
  statements.push(
    d
      .prepare(
        `UPDATE workspace_join_links SET uses = uses + 1, last_used_at = ?
         WHERE id = ? AND revoked_at IS NULL AND (max_uses IS NULL OR uses < max_uses)
           AND (expires_at IS NULL OR expires_at > ?) AND ${ACTIVE_MEMBER}`,
      )
      .bind(now, link.id, now, ws.id, userId),
  );
  const results = await d.batch(statements);
  invalidateMembership(ws.id, userId);
  invalidateUserWorkspaces(userId);
  const joined = (results[0]?.meta.changes ?? 0) > 0;
  if (!joined) {
    const fresh = await first<JoinLinkRow>("SELECT * FROM workspace_join_links WHERE id = ?", [
      link.id,
    ]);
    const why = fresh ? joinLinkProblem(fresh, nowIso()) : "not_found";
    return { ok: false, reason: why ?? "workspace_full" };
  }
  await joinDefaultTeamspaces(ws, [userId]);
  await bumpPermissionVersion(userId);
  await recordActivity({
    actorId: userId,
    workspaceId: ws.id,
    kind: "member.joined_by_link",
    payload: { linkId: link.id },
  });
  return { ok: true };
}

export type SignUpInput = {
  token: string;
  name: string;
  login: string;
  password: string;
  ipKey: string | null;
};

export type SignUpResult =
  | { ok: true; userId: string; workspace: WorkspaceRecord }
  | { ok: false; reason: JoinLinkFailure | SignUpProblem };

export type SignUpProblem =
  | "rate"
  | "taken"
  | "name"
  | "login"
  | "password"
  | "password_signup_off";

export async function signUpWithJoinLink(input: SignUpInput): Promise<SignUpResult> {
  const limit = await rateLimit(`joinsignup:ip:${input.ipKey ?? "unknown"}`, 10, 3600, {
    durable: true,
  });
  if (!limit.ok) return { ok: false, reason: "rate" };

  const found = await findJoinTarget(input.token);
  if (!found.ok) return found;
  if (!policyOf(found.target.workspace.settingsJson).allowPasswordSignup)
    return { ok: false, reason: "password_signup_off" };

  const name = input.name.trim().replace(/\s+/g, " ");
  if (!name || name.length > NAME_MAX) return { ok: false, reason: "name" };
  let login: string;
  try {
    login = validateLogin(input.login);
  } catch {
    return { ok: false, reason: "login" };
  }
  try {
    validatePassword(input.password);
  } catch {
    return { ok: false, reason: "password" };
  }

  const taken = await first<{ user_id: string }>(
    "SELECT user_id FROM user_credentials WHERE login = ?",
    [login],
  );
  if (taken) return { ok: false, reason: "taken" };

  const userId = newId();
  const now = nowIso();
  const passwordHash = await hashPassword(input.password);
  const d = raw();
  try {
    await d.batch([
      d
        .prepare(
          `INSERT INTO users (id, discord_id, username, global_name, avatar_url, email, role, discord_roles_json, color, last_seen_at, disabled, created_at, updated_at)
           VALUES (?, ?, ?, ?, NULL, NULL, 'member', '[]', ?, ?, 0, ?, ?)`,
        )
        .bind(userId, `local:${userId}`, login, name, colorForUser(userId), now, now, now),
      d
        .prepare(
          `INSERT INTO user_credentials (user_id, login, password_hash, failed_count, created_at, updated_at)
           VALUES (?, ?, ?, 0, ?, ?)`,
        )
        .bind(userId, login, passwordHash, now, now),
    ]);
  } catch (error) {
    if (String(error).includes("UNIQUE")) return { ok: false, reason: "taken" };
    throw error;
  }

  const claimed = await claimJoinLink(userId, found.target);
  if (!claimed.ok) {
    await d.batch([
      d.prepare("DELETE FROM user_credentials WHERE user_id = ?").bind(userId),
      d.prepare("DELETE FROM users WHERE id = ?").bind(userId),
    ]);
    return claimed;
  }
  return { ok: true, userId, workspace: found.target.workspace };
}

export async function disconnectDiscord(ctx: WorkspaceContext): Promise<void> {
  if (!ctx.workspace.discordGuildId) throw conflict("This workspace is not linked to Discord");
  const now = nowIso();
  const d = raw();
  await d.batch([
    d
      .prepare(
        `UPDATE workspace SET discord_guild_id = NULL, discord_guild_name = NULL, discord_guild_icon = NULL,
           last_sync_at = NULL, updated_at = ? WHERE id = ?`,
      )
      .bind(now, ctx.workspace.id),
    d
      .prepare(
        `UPDATE workspace_members SET source = 'link', role_source = CASE WHEN role = 'owner' THEN role_source ELSE 'manual' END,
           updated_at = ? WHERE workspace_id = ? AND source = 'discord'`,
      )
      .bind(now, ctx.workspace.id),
  ]);
  invalidateWorkspace(ctx.workspace.id);
  await recordActivity({
    actorId: ctx.user.id,
    workspaceId: ctx.workspace.id,
    kind: "workspace.discord_disconnected",
    payload: { guildId: ctx.workspace.discordGuildId },
  });
}
