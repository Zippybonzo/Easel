import { badRequest, forbidden, notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import type { SessionUser } from "@/server/auth/session";
import { invalidateSessionCache } from "@/server/auth/session";
import { all, db } from "@/server/db/client";
import { recordActivity } from "@/server/db/queries/activity";
import { setMemberDisabled, setMemberRole } from "@/server/db/queries/workspace";
import { users } from "@/server/db/schema";
import { bumpPermissionVersion } from "@/server/permissions";
import { eq } from "drizzle-orm";
import { z } from "zod";

async function requireManageable(
  actor: SessionUser,
  userId: string,
  change: { role?: string; disabled?: boolean },
) {
  const target = await db().query.users.findFirst({ where: eq(users.id, userId) });
  if (!target) throw notFound("Member not found");
  if (target.role !== "owner") return;
  if (actor.role !== "owner") throw forbidden("Only an owner can change another owner");
  const losesOwner = (change.role && change.role !== "owner") || change.disabled === true;
  if (!losesOwner) return;
  const owners = await all<{ n: number }>(
    "SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND disabled = 0 AND id <> ?",
    [userId],
  );
  if (!owners[0]?.n) throw badRequest("A workspace needs at least one owner");
}

export const PATCH = route(async (request, { params }) => {
  const { userId } = await params;
  const { user } = await requireAuthContext();
  if (!["owner", "admin"].includes(user.role)) throw forbidden("Only admins can change roles");
  const body = await parseBody(
    request,
    z.object({
      role: z.enum(["owner", "admin", "member", "guest"]).optional(),
      disabled: z.boolean().optional(),
    }),
  );
  await requireManageable(user, userId, body);
  if (body.role) {
    if (body.role === "owner" && user.role !== "owner")
      throw forbidden("Only an owner can make someone an owner");
    await setMemberRole(userId, body.role);
    await recordActivity({
      actorId: user.id,
      kind: "member.role_changed",
      payload: { userId, role: body.role },
    });
  }
  if (body.disabled !== undefined) await setMemberDisabled(userId, body.disabled);
  await invalidateSessionCache(userId);
  await bumpPermissionVersion(userId);
  return json({ ok: true });
});

export const DELETE = route(async (_request, { params }) => {
  const { userId } = await params;
  const { user } = await requireAuthContext();
  if (!["owner", "admin"].includes(user.role)) throw forbidden("Only admins can remove members");
  await requireManageable(user, userId, { disabled: true });
  await setMemberDisabled(userId, true);
  await invalidateSessionCache(userId);
  return json({ ok: true });
});
