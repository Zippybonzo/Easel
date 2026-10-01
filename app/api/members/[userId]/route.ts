import { badRequest, forbidden, notFound } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import { invalidateSessionCache } from "@/server/auth/session";
import { all } from "@/server/db/client";
import { recordActivity } from "@/server/db/queries/activity";
import { setMemberRole, setMemberStatus } from "@/server/db/queries/workspace";
import { type WorkspaceContext, requireWorkspaceAdmin } from "@/server/tenancy/context";
import { removeGuest } from "@/server/tenancy/invites";
import { getMembership } from "@/server/tenancy/workspaces";
import { z } from "zod";

async function requireManageable(
  ctx: WorkspaceContext,
  userId: string,
  change: { role?: string; disabled?: boolean },
) {
  const target = await getMembership(ctx.workspace.id, userId);
  if (!target) throw notFound("Member not found");
  if (userId === ctx.user.id && change.disabled) throw badRequest("You cannot remove yourself");
  if (target.role !== "owner") return target;
  if (ctx.role !== "owner") throw forbidden("Only an owner can change another owner");
  const losesOwner = (change.role && change.role !== "owner") || change.disabled === true;
  if (!losesOwner) return target;
  const owners = await all<{ n: number }>(
    "SELECT COUNT(*) AS n FROM workspace_members WHERE workspace_id = ? AND role = 'owner' AND status = 'active' AND user_id <> ?",
    [ctx.workspace.id, userId],
  );
  if (!owners[0]?.n) throw badRequest("A workspace needs at least one owner");
  return target;
}

export const PATCH = route(async (request, { params }) => {
  const { userId } = await params;
  const ctx = await requireWorkspaceAdmin();
  const body = await parseBody(
    request,
    z.object({
      role: z.enum(["owner", "admin", "member", "guest"]).optional(),
      disabled: z.boolean().optional(),
    }),
  );
  const target = await requireManageable(ctx, userId, body);
  if (body.role) {
    if (body.role === "owner" && ctx.role !== "owner")
      throw forbidden("Only an owner can make someone an owner");
    if (target.role === "guest" && target.source === "invite" && body.role !== "guest")
      throw badRequest("Send guests a workspace invite link to make them members");
    await setMemberRole(ctx.workspace.id, userId, body.role, ctx.user.id);
    await recordActivity({
      actorId: ctx.user.id,
      workspaceId: ctx.workspace.id,
      kind: "member.role_changed",
      payload: { userId, role: body.role },
    });
  }
  if (body.disabled !== undefined)
    await setMemberStatus(ctx.workspace.id, userId, !body.disabled, ctx.user.id);
  await invalidateSessionCache(userId);
  return json({ ok: true });
});

export const DELETE = route(async (request, { params }) => {
  const { userId } = await params;
  const ctx = await requireWorkspaceAdmin();
  const target = await requireManageable(ctx, userId, { disabled: true });
  if (target.role === "guest" || new URL(request.url).searchParams.get("guest") === "1")
    await removeGuest(ctx.workspace.id, userId, ctx.user.id);
  else await setMemberStatus(ctx.workspace.id, userId, false, ctx.user.id);
  await invalidateSessionCache(userId);
  return json({ ok: true });
});
