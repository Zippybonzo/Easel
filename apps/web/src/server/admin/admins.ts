import { type AdminRole, isAdminRole } from "@/lib/admin-rbac";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { env } from "../cf";
import { all, db } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { platformAdmins, users } from "../db/schema";
import {
  type PlatformAdminContext,
  auditEntry,
  invalidatePlatformAdmins,
} from "../tenancy/platform";

export const envAdminDiscordIds = (): string[] =>
  (env().PLATFORM_ADMIN_DISCORD_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

type AdminUser = { id: string; discord_id: string; username: string; global_name: string | null };

export async function listPlatformAdmins() {
  const ids = envAdminDiscordIds();
  const envAdmins: AdminUser[] = [];
  for (const slice of chunked(ids))
    envAdmins.push(
      ...(await all<AdminUser>(
        `SELECT id, discord_id, username, global_name FROM users WHERE discord_id IN (${placeholders(slice)})`,
        slice,
      )),
    );
  const known = new Set(envAdmins.map((u) => u.discord_id));
  const tableAdmins = await all<
    AdminUser & {
      granted_at: string;
      granted_by: string | null;
      note: string | null;
      role: string;
    }
  >(
    `SELECT u.id, u.discord_id, u.username, u.global_name, a.granted_at, a.granted_by, a.note, a.role
     FROM platform_admins a JOIN users u ON u.id = a.user_id
     WHERE a.revoked_at IS NULL ORDER BY a.granted_at`,
  );
  return {
    envIds: ids,
    envAdmins,
    unknownEnvIds: ids.filter((id) => !known.has(id)),
    tableAdmins,
  };
}

export async function grantAdmin(
  actor: PlatformAdminContext,
  userId: string,
  note: string | null,
  role: AdminRole,
  ip: string | null,
) {
  const target = await db().query.users.findFirst({ where: eq(users.id, userId) });
  if (!target) throw notFound("User not found");
  if (envAdminDiscordIds().includes(target.discordId))
    throw conflict("This user is already an administrator through the environment");
  const existing = await db().query.platformAdmins.findFirst({
    where: eq(platformAdmins.userId, userId),
  });
  if (existing && !existing.revokedAt) throw conflict("This user is already an administrator");
  const now = nowIso();
  await db().batch([
    db()
      .insert(platformAdmins)
      .values({ userId, grantedBy: actor.user.id, grantedAt: now, note, role })
      .onConflictDoUpdate({
        target: platformAdmins.userId,
        set: {
          grantedBy: actor.user.id,
          grantedAt: now,
          note,
          role,
          revokedAt: null,
          revokedBy: null,
        },
      }),
    auditEntry(actor, {
      action: "admin.grant",
      targetType: "user",
      targetId: userId,
      metadata: { note, role },
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
  invalidatePlatformAdmins();
}

export async function revokeAdmin(actor: PlatformAdminContext, userId: string, ip: string | null) {
  if (userId === actor.user.id) throw badRequest("You cannot revoke yourself");
  const target = await db().query.users.findFirst({ where: eq(users.id, userId) });
  if (!target) throw notFound();
  if (envAdminDiscordIds().includes(target.discordId))
    throw badRequest("Environment administrators cannot be revoked here");
  const row = await db().query.platformAdmins.findFirst({
    where: eq(platformAdmins.userId, userId),
  });
  if (!row || row.revokedAt) throw notFound();
  await db().batch([
    db()
      .update(platformAdmins)
      .set({ revokedAt: nowIso(), revokedBy: actor.user.id })
      .where(eq(platformAdmins.userId, userId)),
    auditEntry(actor, {
      action: "admin.revoke",
      targetType: "user",
      targetId: userId,
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
  invalidatePlatformAdmins();
}

export async function changeAdminRole(
  actor: PlatformAdminContext,
  userId: string,
  role: AdminRole,
  ip: string | null,
) {
  if (!isAdminRole(role)) throw badRequest("Unknown role");
  if (userId === actor.user.id) throw badRequest("You cannot change your own role");
  const target = await db().query.users.findFirst({ where: eq(users.id, userId) });
  if (!target) throw notFound();
  if (envAdminDiscordIds().includes(target.discordId))
    throw badRequest("Environment administrators are always owners");
  const row = await db().query.platformAdmins.findFirst({
    where: eq(platformAdmins.userId, userId),
  });
  if (!row || row.revokedAt) throw notFound();
  await db().batch([
    db().update(platformAdmins).set({ role }).where(eq(platformAdmins.userId, userId)),
    auditEntry(actor, {
      action: "admin.role",
      targetType: "user",
      targetId: userId,
      metadata: { from: row.role, to: role },
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
  invalidatePlatformAdmins();
}
