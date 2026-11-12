import { notFound } from "@/lib/errors";
import type { SessionUser } from "../auth/session";
import { getTeamspace, teamspaceMemberRole } from "../db/queries/teamspaces";
import { activeRoleIn, resolveTeamspacePermission } from "./targets";
import type { TeamspaceActor } from "./teamspace-rules";

/** The teamspace plus who the caller is in it; anyone who cannot see it gets a 404. */
export async function loadTeamspaceActor(user: SessionUser, teamspaceId: string) {
  const level = await resolveTeamspacePermission(user, teamspaceId, { includeArchived: true });
  const teamspace = level === "none" ? null : await getTeamspace(teamspaceId);
  const access = teamspace ? await activeRoleIn(user, teamspace.workspaceId) : null;
  if (!teamspace || !access)
    throw notFound("This teamspace does not exist, or you do not have access to it");
  const actor: TeamspaceActor = {
    workspaceRole: access.role,
    membershipRole: await teamspaceMemberRole(teamspaceId, user.id),
  };
  return { teamspace, actor, workspace: access.workspace };
}
