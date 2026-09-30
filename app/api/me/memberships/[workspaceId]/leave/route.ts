import { badRequest, notFound } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { invalidateSessionCache } from "@/server/auth/session";
import { removeMemberAndShares } from "@/server/tenancy/invites";
import { getMembership } from "@/server/tenancy/workspaces";

export const POST = route(async (_request, { params }) => {
  const { workspaceId } = await params;
  const { user } = await requireAuthContext();
  const membership = await getMembership(workspaceId, user.id);
  if (!membership || membership.status !== "active") throw notFound("Workspace not found");
  if (membership.role === "owner")
    throw badRequest("Owners cannot leave. Ask another owner to take over first");
  await removeMemberAndShares(workspaceId, user.id, {
    actorId: user.id,
    reason: "left_workspace",
    dropShares: membership.role === "guest",
  });
  await invalidateSessionCache(user.id);
  return json({ ok: true });
});
