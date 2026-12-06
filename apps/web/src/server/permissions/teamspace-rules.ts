import type { TeamspaceInvite } from "@/lib/teamspace-settings";

type WorkspaceRole = "owner" | "admin" | "member" | "guest";
type TeamspaceRole = "owner" | "editor" | "commenter" | "viewer";
type Access = "open" | "closed" | "private";

export type TeamspaceActor = {
  workspaceRole: WorkspaceRole;
  membershipRole: TeamspaceRole | null;
};

export const isWorkspaceAdmin = (role: WorkspaceRole) => role === "owner" || role === "admin";

/** Workspace owners and admins, and the teamspace's own owners, manage a teamspace. */
export const canManageTeamspace = (actor: TeamspaceActor): boolean =>
  actor.workspaceRole !== "guest" &&
  (isWorkspaceAdmin(actor.workspaceRole) || actor.membershipRole === "owner");

/** When a teamspace lets members invite, editors can add people too (never as owners). */
export function canInviteToTeamspace(actor: TeamspaceActor, invite: TeamspaceInvite): boolean {
  if (canManageTeamspace(actor)) return true;
  if (actor.workspaceRole === "guest") return false;
  return invite === "members" && actor.membershipRole === "editor";
}

export type MemberChange = {
  role: TeamspaceRole;
  targetIsMember: boolean;
};

export function canSetTeamspaceMember(
  actor: TeamspaceActor,
  invite: TeamspaceInvite,
  change: MemberChange,
): boolean {
  if (canManageTeamspace(actor)) return true;
  if (!canInviteToTeamspace(actor, invite)) return false;
  return !change.targetIsMember && change.role !== "owner";
}

export type JoinOutcome = "member" | "join" | "request" | "forbidden";

export function joinOutcome(actor: TeamspaceActor, access: Access): JoinOutcome {
  if (actor.workspaceRole === "guest") return "forbidden";
  if (actor.membershipRole) return "member";
  if (isWorkspaceAdmin(actor.workspaceRole)) return "join";
  if (access === "open") return "join";
  if (access === "closed") return "request";
  return "forbidden";
}

/** A teamspace has to keep at least one owner, so the last one cannot leave or be demoted. */
export function leavesTeamspaceOwnerless(
  owners: string[],
  userId: string,
  nextRole: TeamspaceRole | null,
): boolean {
  if (!owners.includes(userId) || nextRole === "owner") return false;
  return owners.length <= 1;
}
