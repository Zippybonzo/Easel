import {
  type PermissionLevel,
  highest,
  lowest,
  shareRoleToLevel,
  teamspaceRoleToLevel,
} from "./types";

export type ShareInput = {
  subjectType: "user" | "teamspace" | "everyone" | "public";
  subjectId: string;
  role: "full" | "edit" | "comment" | "view";
};

export type ComputeInput = {
  user: { id: string; role: "owner" | "admin" | "member" | "guest" } | null;
  page: {
    id: string;
    /**
     * `agent` is an AI agent's own page. It is neither private nor in a teamspace, so it takes
     * the ordinary path: shares first, then owners and admins by role, then an "everyone" share.
     */
    parentType: "teamspace" | "page" | "database" | "workspace_private" | "agent";
    teamspaceId: string | null;
    createdBy: string | null;
    privateRoot?: { createdBy: string | null } | null;
  };
  shares: ShareInput[];
  teamspace: {
    id: string;
    access: "open" | "closed" | "private";
    defaultRole: "editor" | "commenter" | "viewer";
  } | null;
  membershipRole: "owner" | "editor" | "commenter" | "viewer" | null;
  isPublished: boolean;
  adminsSeePrivateTeamspaces: boolean;
};

export function computePermission(input: ComputeInput): PermissionLevel {
  const { user, page, shares, teamspace, membershipRole } = input;

  const publicLevel: PermissionLevel = input.isPublished ? "view" : "none";
  if (!user) return publicLevel;

  const userShare = shares.find((s) => s.subjectType === "user" && s.subjectId === user.id);
  if (user.role === "guest")
    return highest(
      userShare ? lowest(shareRoleToLevel(userShare.role), "edit") : "none",
      publicLevel,
    );
  if (userShare) return shareRoleToLevel(userShare.role);

  // A private page (and everything beneath it) belongs to whoever made it, whatever their
  // workspace role: owners and admins see someone else's private page only when it is shared
  // with them, exactly like members.
  const privateOwner =
    page.parentType === "workspace_private"
      ? page.createdBy
      : page.privateRoot
        ? page.privateRoot.createdBy
        : undefined;
  if (privateOwner !== undefined) return privateOwner === user.id ? "full" : publicLevel;

  if (user.role === "owner") return "full";

  if (user.role === "admin") {
    if (!teamspace || teamspace.access !== "private") return "full";
    if (input.adminsSeePrivateTeamspaces) return "full";
    return highest(membershipRole ? teamspaceRoleToLevel(membershipRole) : "none", publicLevel);
  }

  const everyone = shares.find((s) => s.subjectType === "everyone");

  const levels: PermissionLevel[] = [];
  const teamspaceOverride = shares.find(
    (s) => s.subjectType === "teamspace" && s.subjectId === teamspace?.id,
  );

  if (teamspace) {
    if (membershipRole)
      levels.push(
        teamspaceOverride
          ? shareRoleToLevel(teamspaceOverride.role)
          : teamspaceRoleToLevel(membershipRole),
      );
    else if (teamspace.access === "open")
      levels.push(
        teamspaceOverride
          ? shareRoleToLevel(teamspaceOverride.role)
          : teamspaceRoleToLevel(teamspace.defaultRole),
      );
    else if (teamspace.access === "closed")
      levels.push(teamspaceOverride ? shareRoleToLevel(teamspaceOverride.role) : "view");
  }

  if (everyone) levels.push(shareRoleToLevel(everyone.role));

  return highest(publicLevel, ...levels);
}
