import { badRequest, forbidden, notFound } from "@/lib/errors";
import { and, eq } from "drizzle-orm";
import type { SessionUser } from "../auth/session";
import { db, first } from "../db/client";
import { teamspaceMembers, teamspaces } from "../db/schema";
import { computePermission } from "./compute";
import { requirePermission, workspaceSettings } from "./resolve";
import { type PermissionLevel, atLeast } from "./types";

export type ParentType = "teamspace" | "page" | "database" | "workspace_private";

export async function resolveTeamspacePermission(
  user: SessionUser,
  teamspaceId: string,
  options: { includeArchived?: boolean } = {},
): Promise<PermissionLevel> {
  const teamspace = await db().query.teamspaces.findFirst({
    where: eq(teamspaces.id, teamspaceId),
  });
  if (!teamspace || (teamspace.archived && !options.includeArchived)) return "none";
  const membership = await db().query.teamspaceMembers.findFirst({
    where: and(eq(teamspaceMembers.teamspaceId, teamspaceId), eq(teamspaceMembers.userId, user.id)),
  });
  const settings = await workspaceSettings();
  return computePermission({
    user: { id: user.id, role: user.role },
    page: { id: "", parentType: "teamspace", teamspaceId, createdBy: null },
    shares: [],
    teamspace: { id: teamspace.id, access: teamspace.access, defaultRole: teamspace.defaultRole },
    membershipRole: membership ? membership.role : null,
    isPublished: false,
    adminsSeePrivateTeamspaces: settings?.adminsSeePrivateTeamspaces ?? true,
  });
}

export async function requireTeamspacePermission(
  user: SessionUser,
  teamspaceId: string,
  required: PermissionLevel,
): Promise<PermissionLevel> {
  const level = await resolveTeamspacePermission(user, teamspaceId);
  if (level === "none")
    throw notFound("This teamspace does not exist, or you do not have access to it");
  if (!atLeast(level, required)) throw forbidden();
  return level;
}

export async function requireTeamspaceManager(
  user: SessionUser,
  teamspaceId: string,
): Promise<void> {
  const level = await resolveTeamspacePermission(user, teamspaceId, { includeArchived: true });
  if (level === "none")
    throw notFound("This teamspace does not exist, or you do not have access to it");
  if (user.role === "owner" || user.role === "admin") return;
  const membership = await db().query.teamspaceMembers.findFirst({
    where: and(eq(teamspaceMembers.teamspaceId, teamspaceId), eq(teamspaceMembers.userId, user.id)),
  });
  if (membership?.role !== "owner") throw forbidden("Only teamspace owners can change this");
}

export async function requireParentPermission(
  user: SessionUser,
  parentType: ParentType,
  parentId: string | null,
  required: PermissionLevel = "edit",
): Promise<void> {
  if (parentType === "workspace_private") {
    if (parentId) throw badRequest("A private page cannot have a parent id");
    const level = computePermission({
      user: { id: user.id, role: user.role },
      page: { id: "", parentType: "workspace_private", teamspaceId: null, createdBy: user.id },
      shares: [],
      teamspace: null,
      membershipRole: null,
      isPublished: false,
      adminsSeePrivateTeamspaces: true,
    });
    if (!atLeast(level, required)) throw forbidden("You cannot create private pages");
    return;
  }
  if (!parentId) throw badRequest("A parent id is required");
  if (parentType === "teamspace") {
    await requireTeamspacePermission(user, parentId, required);
    return;
  }
  await requirePermission(user, parentId, required);
  const parent = await first<{ kind: string; archived: number }>(
    "SELECT kind, archived FROM pages WHERE id = ?",
    [parentId],
  );
  if (!parent) throw notFound();
  if (parent.archived) throw badRequest("The destination is in the trash");
  if (parentType === "database" && parent.kind !== "database")
    throw badRequest("The destination is not a database");
}
