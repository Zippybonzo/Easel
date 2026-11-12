import { badRequest, forbidden, notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { db, first } from "@/server/db/client";
import { createNotification } from "@/server/db/queries/notifications";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import {
  removeTeamspaceMember,
  setTeamspaceMember,
  teamspaceMemberRole,
  teamspaceOwnerIds,
} from "@/server/db/queries/teamspaces";
import { users } from "@/server/db/schema";
import { requireTeamspaceManager } from "@/server/permissions/targets";
import { loadTeamspaceActor } from "@/server/permissions/teamspace-access";
import {
  canManageTeamspace,
  canSetTeamspaceMember,
  isWorkspaceAdmin,
  leavesTeamspaceOwnerless,
} from "@/server/permissions/teamspace-rules";
import { eq } from "drizzle-orm";
import { z } from "zod";

const LAST_OWNER = "Make someone else an owner first";

export const PUT = route(async (request, { params }) => {
  const { teamspaceId, userId } = await params;
  const { user } = await requireAuthContext();
  const { teamspace, actor } = await loadTeamspaceActor(user, teamspaceId);
  const { role } = await parseBody(
    request,
    z.object({ role: z.enum(["owner", "editor", "commenter", "viewer"]) }),
  );
  const current = await teamspaceMemberRole(teamspaceId, userId);
  const allowed =
    userId === user.id
      ? canManageTeamspace(actor)
      : canSetTeamspaceMember(actor, teamspace.settings.invite, {
          role,
          targetIsMember: !!current,
        });
  if (!allowed) throw forbidden("Only teamspace owners can change this");
  const member = await db().query.users.findFirst({ where: eq(users.id, userId) });
  if (!member || member.disabled) throw notFound("Member not found");
  if (
    !isWorkspaceAdmin(actor.workspaceRole) &&
    leavesTeamspaceOwnerless(await teamspaceOwnerIds(teamspaceId), userId, role)
  )
    throw badRequest(LAST_OWNER);
  await setTeamspaceMember(teamspaceId, userId, role, user.id);
  if (!current && userId !== user.id)
    await createNotification({
      userId,
      kind: "teamspace_invite",
      workspaceId: teamspace.workspaceId,
      actorId: user.id,
      payload: { teamspaceId, snippet: teamspace.name },
    }).catch(() => null);
  await invalidateSidebar();
  return json({ ok: true });
});

export const DELETE = route(async (_request, { params }) => {
  const { teamspaceId, userId } = await params;
  const { user } = await requireAuthContext();
  if (userId !== user.id) await requireTeamspaceManager(user, teamspaceId);
  const { actor } = await loadTeamspaceActor(user, teamspaceId);
  const owners = await teamspaceOwnerIds(teamspaceId);
  if (!isWorkspaceAdmin(actor.workspaceRole) && leavesTeamspaceOwnerless(owners, userId, null)) {
    const others = await first<{ n: number }>(
      "SELECT COUNT(*) AS n FROM teamspace_members WHERE teamspace_id = ? AND user_id != ?",
      [teamspaceId, userId],
    );
    if (others?.n) throw badRequest(LAST_OWNER);
  }
  await removeTeamspaceMember(teamspaceId, userId);
  await invalidateSidebar();
  return json({ ok: true });
});
