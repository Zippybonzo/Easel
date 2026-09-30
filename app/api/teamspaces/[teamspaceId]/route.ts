import { forbidden, notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import {
  deleteTeamspace,
  teamspaceDiscordRoleList,
  teamspaceMemberList,
  updateTeamspace,
} from "@/server/db/queries/teamspaces";
import { requireIconFile } from "@/server/files";
import {
  requireTeamspaceManager,
  resolveTeamspacePermission,
  teamspaceWorkspaceId,
} from "@/server/permissions/targets";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { teamspaceId } = await params;
  const { user } = await requireAuthContext();
  if ((await resolveTeamspacePermission(user, teamspaceId, { includeArchived: true })) === "none")
    throw notFound("This teamspace does not exist, or you do not have access to it");
  return json({
    members: await teamspaceMemberList(teamspaceId),
    discordRoles: await teamspaceDiscordRoleList(teamspaceId),
  });
});

export const PATCH = route(async (request, { params }) => {
  const { teamspaceId } = await params;
  const { user } = await requireAuthContext();
  await requireTeamspaceManager(user, teamspaceId);
  const body = await parseBody(
    request,
    z.object({
      name: z.string().max(120).optional(),
      icon: z.string().nullable().optional(),
      description: z.string().nullable().optional(),
      access: z.enum(["open", "closed", "private"]).optional(),
      defaultRole: z.enum(["editor", "commenter", "viewer"]).optional(),
      archived: z.boolean().optional(),
    }),
  );
  await requireIconFile(body.icon, user, await teamspaceWorkspaceId(teamspaceId));
  const teamspace = await updateTeamspace(teamspaceId, body);
  await invalidateSidebar();
  return json({ teamspace });
});

export const DELETE = route(async (_request, { params }) => {
  const { teamspaceId } = await params;
  const { user } = await requireWorkspaceAdmin({
    workspaceId: await teamspaceWorkspaceId(teamspaceId),
  });
  await requireTeamspaceManager(user, teamspaceId);
  await deleteTeamspace(teamspaceId);
  await invalidateSidebar();
  return json({ ok: true });
});
