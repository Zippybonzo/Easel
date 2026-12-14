import { type AdminRole, type AdminScope, isAdminRole, roleCan } from "@/lib/admin-rbac";
import { forbidden, notFound, unauthorized } from "@/lib/errors";
import { hmacHex } from "@/lib/hash";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { type AuthContext, getAuth } from "../auth/current-user";
import { localCached, localDeletePrefix } from "../cache/local";
import { env } from "../cf";
import { db } from "../db/client";
import { adminAuditLog, platformAdmins } from "../db/schema";

export type PlatformAdminKind = "env_admin" | "platform_admin";

const envAdminIds = (): Set<string> =>
  new Set(
    (env().PLATFORM_ADMIN_DISCORD_IDS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );

export type PlatformAdminAccess = { kind: PlatformAdminKind; role: AdminRole };

/** How this person is an administrator, and in which role. Environment admins are owners. */
export async function platformAdminAccess(user: {
  id: string;
  discordId: string;
}): Promise<PlatformAdminAccess | null> {
  if (envAdminIds().has(user.discordId)) return { kind: "env_admin", role: "owner" };
  return localCached(`padmin:${user.id}`, 30_000, async () => {
    const row = await db().query.platformAdmins.findFirst({
      where: eq(platformAdmins.userId, user.id),
    });
    if (!row || row.revokedAt) return null;
    return {
      kind: "platform_admin" as const,
      role: isAdminRole(row.role) ? row.role : ("admin" as const),
    };
  });
}

export async function platformAdminKind(user: {
  id: string;
  discordId: string;
}): Promise<PlatformAdminKind | null> {
  return (await platformAdminAccess(user))?.kind ?? null;
}

export const invalidatePlatformAdmins = () => localDeletePrefix("padmin:");

export type PlatformAdminContext = AuthContext & {
  adminKind: PlatformAdminKind;
  adminRole: AdminRole;
};

/** Any administrator, whatever their role. Prefer `requireAdmin(scope)` for anything that acts. */
export async function requirePlatformAdmin(): Promise<PlatformAdminContext> {
  const auth = await getAuth();
  if (!auth) throw unauthorized();
  if (auth.tokenWorkspaceId) throw notFound();
  const access = await platformAdminAccess(auth.user);
  if (!access) throw notFound();
  return { ...auth, adminKind: access.kind, adminRole: access.role };
}

/**
 * An administrator whose role holds `scope`. Someone who is an admin but lacks the scope gets
 * a 403 (they know the console exists); everyone else gets the same 404 as before.
 */
export async function requireAdmin(scope: AdminScope): Promise<PlatformAdminContext> {
  const admin = await requirePlatformAdmin();
  if (!roleCan(admin.adminRole, scope)) throw forbidden("Your role cannot do this");
  return admin;
}

export function auditEntry(
  actor: PlatformAdminContext | null,
  entry: {
    action: string;
    targetType: string;
    targetId?: string | null;
    workspaceId?: string | null;
    reason?: string | null;
    metadata?: Record<string, unknown>;
    ipHash?: string | null;
    visibleToWorkspace?: boolean;
  },
) {
  return db()
    .insert(adminAuditLog)
    .values({
      id: newId(),
      createdAt: nowIso(),
      actorUserId: actor?.user.id ?? null,
      actorKind: actor?.adminKind ?? "system",
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId ?? null,
      workspaceId: entry.workspaceId ?? null,
      reason: entry.reason ?? null,
      metadataJson: actor
        ? { ...(entry.metadata ?? {}), actorRole: actor.adminRole }
        : (entry.metadata ?? {}),
      ipHash: entry.ipHash ?? null,
      visibleToWorkspace: entry.visibleToWorkspace ? 1 : 0,
    });
}

export async function hashIp(ip: string | null): Promise<string | null> {
  return ip ? hmacHex(env().SESSION_SECRET, ip) : null;
}
