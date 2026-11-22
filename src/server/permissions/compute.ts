import {
  type PermissionLevel,
  highest,
  lowest,
  shareRoleToLevel,
  teamspaceRoleToLevel,
} from "./types";

export type ShareInput = {
  /**
   * `restricted` is not a person: it says the page (and, inherited, everything beneath it) opens
   * only for people added by name. Its role is what everyone else gets: `none` hides it from
   * them, `comment` lets them read, comment and suggest but not edit. See docs/permissions.md.
   */
  subjectType: "user" | "teamspace" | "everyone" | "public" | "restricted";
  subjectId: string;
  role: "full" | "edit" | "comment" | "view" | "none";
  /** Set by the resolver; a share without them is taken as the page's own. */
  inherited?: boolean;
  sourcePageId?: string | null;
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
  /**
   * The page's id followed by its ancestors' ids, nearest first. Only needed when a restriction
   * is inherited and the viewer's share came from elsewhere: it tells whether that share was
   * given at or below the restriction (they were added) or above it (they were not).
   */
  ancestry?: string[];
};

const depthOf = (share: ShareInput, ancestry: string[] | undefined): number =>
  !share.inherited ? 0 : (ancestry?.indexOf(share.sourcePageId ?? "") ?? -1);

/**
 * The viewer's share, if it counts as "added by name" under a restriction: given on the
 * restricted page itself or somewhere between it and this page. A share inherited from above the
 * restriction (someone was invited to the parent) does not open a restricted child.
 */
export function listedShare(
  shares: ShareInput[],
  userId: string,
  ancestry?: string[],
): ShareInput | null {
  const share = shares.find((s) => s.subjectType === "user" && s.subjectId === userId);
  if (!share) return null;
  const restriction = shares.find((s) => s.subjectType === "restricted");
  if (!restriction) return share;
  if (!share.inherited) return share;
  if (restriction.inherited && share.sourcePageId === restriction.sourcePageId) return share;
  const at = depthOf(share, ancestry);
  const limit = depthOf(restriction, ancestry);
  return at >= 0 && limit >= 0 && at <= limit ? share : null;
}

export function computePermission(input: ComputeInput): PermissionLevel {
  const restriction = input.shares.find((s) => s.subjectType === "restricted");
  if (!restriction || !input.user) return computeOpen(input);
  const listed = listedShare(input.shares, input.user.id, input.ancestry);
  if (listed) {
    const level = shareRoleToLevel(listed.role);
    return input.user.role === "guest" ? lowest(level, "edit") : level;
  }
  // Everyone not added: hidden, or read, comment and suggest at most. Their own share (from
  // above the restriction) still counts towards that, it just can't lift them past it.
  if (restriction.role !== "none") return lowest(computeOpen(input), "comment");
  return input.isPublished ? "view" : "none";
}

function computeOpen(input: ComputeInput): PermissionLevel {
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
