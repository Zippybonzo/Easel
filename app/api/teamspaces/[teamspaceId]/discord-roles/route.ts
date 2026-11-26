import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { fetchGuildRoles } from "@/server/auth/discord";
import {
  removeTeamspaceDiscordRole,
  setTeamspaceDiscordRole,
  teamspaceDiscordRoleList,
} from "@/server/db/queries/teamspaces";
import { requireTeamspaceManager, teamspaceWorkspaceId } from "@/server/permissions/targets";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { teamspaceId } = await params;
  const { user } = await requireAuthContext();
  await requireTeamspaceManager(user, teamspaceId);
  const ctx = await requireWorkspaceAdmin({ workspaceId: await teamspaceWorkspaceId(teamspaceId) });
  return json({
    mappings: await teamspaceDiscordRoleList(teamspaceId),
    guildRoles: ctx.workspace.discordGuildId
      ? await fetchGuildRoles(ctx.workspace.discordGuildId)
      : [],
  });
});

export const PUT = route(async (request, { params }) => {
  const { teamspaceId } = await params;
  const { user } = await requireWorkspaceAdmin({
    workspaceId: await teamspaceWorkspaceId(teamspaceId),
  });
  await requireTeamspaceManager(user, teamspaceId);
  const body = await parseBody(
    request,
    z.object({
      discordRoleId: z.string().regex(/^\d{5,25}$/),
      grantedRole: z.enum(["owner", "editor", "commenter", "viewer"]),
    }),
  );
  await setTeamspaceDiscordRole(teamspaceId, body.discordRoleId, body.grantedRole);
  return json({ ok: true });
});

export const DELETE = route(async (request, { params }) => {
  const { teamspaceId } = await params;
  const { user } = await requireWorkspaceAdmin({
    workspaceId: await teamspaceWorkspaceId(teamspaceId),
  });
  await requireTeamspaceManager(user, teamspaceId);
  const discordRoleId = new URL(request.url).searchParams.get("discordRoleId") ?? "";
  await removeTeamspaceDiscordRole(teamspaceId, discordRoleId);
  return json({ ok: true });
});
