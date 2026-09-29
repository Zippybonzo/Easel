import { type PermissionLevel, highest, shareRoleToLevel, teamspaceRoleToLevel } from "./types";

export type ShareInput = {
  subjectType: "user" | "teamspace" | "everyone" | "public";
  subjectId: string;
  role: "full" | "edit" | "comment" | "view";
};

export type ComputeInput = {
  user: { id: string; role: "owner" | "admin" | "member" | "guest" } | null;
  page: {
    id: string;
    parentType: "teamspace" | "page" | "database" | "workspace_private";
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

  if (!user) return input.isPublished ? "view" : "none";

  const userShare = shares.find((s) => s.subjectType === "user" && s.subjectId === user.id);
  if (userShare) return shareRoleToLevel(userShare.role);

  if (user.role === "owner") return "full";

  if (user.role === "admin") {
    if (!teamspace || teamspace.access !== "private") return "full";
    if (input.adminsSeePrivateTeamspaces) return "full";
    if (membershipRole) return teamspaceRoleToLevel(membershipRole);
    return "none";
  }

  const everyone = shares.find((s) => s.subjectType === "everyone");

  if (user.role === "guest") return everyone ? shareRoleToLevel(everyone.role) : "none";

  const privateOwner =
    page.parentType === "workspace_private"
      ? page.createdBy
      : page.privateRoot
        ? page.privateRoot.createdBy
        : undefined;
  if (privateOwner !== undefined) return privateOwner === user.id ? "full" : "none";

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
  if (!levels.length && input.isPublished) levels.push("view");

  return highest(...levels);
}
