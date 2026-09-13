import { forbidden } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { invalidateSessionCache } from "@/server/auth/session";
import { recordActivity } from "@/server/db/queries/activity";
import { setMemberDisabled, setMemberRole } from "@/server/db/queries/workspace";
import { bumpPermissionVersion } from "@/server/permissions";
import { z } from "zod";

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
  await setMemberDisabled(userId, true);
  await invalidateSessionCache(userId);
  return json({ ok: true });
});
