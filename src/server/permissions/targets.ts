import { badRequest, forbidden, notFound } from "@/lib/errors";
import { and, eq } from "drizzle-orm";
import type { SessionUser } from "../auth/session";
import { db, first } from "../db/client";
import { type WorkspaceRole, teamspaceMembers, teamspaces } from "../db/schema";
import { fallbackWorkspaceId, requestedWorkspaceId } from "../tenancy/context";
import {
  type WorkspaceRecord,
  getMembership,
  getWorkspaceById,
  isUsable,
} from "../tenancy/workspaces";
import { computePermission } from "./compute";
import { requirePermission } from "./resolve";
import { type PermissionLevel, atLeast } from "./types";

export type ParentType = "teamspace" | "page" | "database" | "workspace_private" | "agent";

export async function activeRoleIn(
  user: Pick<SessionUser, "id">,
  workspaceId: string | null | undefined,
): Promise<{ workspace: WorkspaceRecord; role: WorkspaceRole } | null> {
  if (!workspaceId) return null;
  const ws = await getWorkspaceById(workspaceId);
  if (!ws || !isUsable(ws)) return null;
  const membership = await getMembership(ws.id, user.id);
  if (!membership || membership.status !== "active") return null;
  return { workspace: ws, role: membership.role };
}

export async function resolveTeamspacePermission(
  user: SessionUser,
  teamspaceId: string,
  options: { includeArchived?: boolean } = {},
): Promise<PermissionLevel> {
  const teamspace = await db().query.teamspaces.findFirst({
    where: eq(teamspaces.id, teamspaceId),
  });
  if (!teamspace || (teamspace.archived && !options.includeArchived)) return "none";
  const access = await activeRoleIn(user, teamspace.workspaceId);
  if (!access) return "none";
  const membership = await db().query.teamspaceMembers.findFirst({
    where: and(eq(teamspaceMembers.teamspaceId, teamspaceId), eq(teamspaceMembers.userId, user.id)),
  });
  return computePermission({
    user: { id: user.id, role: access.role },
    page: { id: "", parentType: "teamspace", teamspaceId, createdBy: null },
    shares: [],
    teamspace: { id: teamspace.id, access: teamspace.access, defaultRole: teamspace.defaultRole },
    membershipRole: membership ? membership.role : null,
    isPublished: false,
    adminsSeePrivateTeamspaces: access.workspace.settingsJson?.adminsSeePrivateTeamspaces ?? true,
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

export async function teamspaceWorkspaceId(teamspaceId: string): Promise<string | null> {
  const row = await first<{ workspace_id: string | null }>(
    "SELECT workspace_id FROM teamspaces WHERE id = ?",
    [teamspaceId],
  );
  return row?.workspace_id ?? null;
}

export async function requireTeamspaceManager(
  user: SessionUser,
  teamspaceId: string,
): Promise<void> {
  const level = await resolveTeamspacePermission(user, teamspaceId, { includeArchived: true });
  if (level === "none")
    throw notFound("This teamspace does not exist, or you do not have access to it");
  const access = await activeRoleIn(user, await teamspaceWorkspaceId(teamspaceId));
  if (access && (access.role === "owner" || access.role === "admin")) return;
  const membership = await db().query.teamspaceMembers.findFirst({
    where: and(eq(teamspaceMembers.teamspaceId, teamspaceId), eq(teamspaceMembers.userId, user.id)),
  });
  if (membership?.role !== "owner") throw forbidden("Only teamspace owners can change this");
}

export async function currentWorkspaceId(user: Pick<SessionUser, "id">): Promise<string | null> {
  return (await requestedWorkspaceId()) ?? (await fallbackWorkspaceId(user.id));
}

export async function requireParentPermission(
  user: SessionUser,
  parentType: ParentType,
  parentId: string | null,
  required: PermissionLevel = "edit",
  workspaceId?: string | null,
): Promise<{ workspaceId: string }> {
  // An agent's page is made with its agent and stays where it is: nothing is put "in" an agent.
  if (parentType === "agent") throw badRequest("An agent’s page can’t be a destination");
  if (parentType === "workspace_private") {
    if (parentId) throw badRequest("A private page cannot have a parent id");
    const access = await activeRoleIn(user, workspaceId ?? (await currentWorkspaceId(user)));
    if (!access) throw notFound("Workspace not found");
    if (access.role === "guest") throw forbidden("Guests cannot create private pages");
    return { workspaceId: access.workspace.id };
  }
  if (!parentId) throw badRequest("A parent id is required");
  if (parentType === "teamspace") {
    await requireTeamspacePermission(user, parentId, required);
    const ws = await teamspaceWorkspaceId(parentId);
    if (!ws) throw notFound();
    return { workspaceId: ws };
  }
  await requirePermission(user, parentId, required);
  const parent = await first<{
    kind: string;
    archived: number;
    workspace_id: string | null;
    parent_type: string;
  }>("SELECT kind, archived, workspace_id, parent_type FROM pages WHERE id = ?", [parentId]);
  if (!parent?.workspace_id) throw notFound();
  if (parent.archived) throw badRequest("The destination is in the trash");
  // An agent's page holds its own text and nothing else: no pages are filed under it.
  if (parent.parent_type === "agent") throw badRequest("An agent’s page can’t hold other pages");
  if (parentType === "database" && parent.kind !== "database")
    throw badRequest("The destination is not a database");
  return { workspaceId: parent.workspace_id };
}
