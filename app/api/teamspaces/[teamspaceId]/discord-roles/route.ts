import { forbidden } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { fetchGuildRoles } from "@/server/auth/discord";
import { env } from "@/server/cf";
import {
  removeTeamspaceDiscordRole,
  setTeamspaceDiscordRole,
  teamspaceDiscordRoleList,
} from "@/server/db/queries/teamspaces";
import { requireTeamspaceManager } from "@/server/permissions/targets";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { teamspaceId } = await params;
  const { user } = await requireAuthContext();
  await requireTeamspaceManager(user, teamspaceId);
  return json({
    mappings: await teamspaceDiscordRoleList(teamspaceId),
    guildRoles: await fetchGuildRoles(env().WORKSPACE_DISCORD_GUILD_ID),
  });
});

export const PUT = route(async (request, { params }) => {
  const { teamspaceId } = await params;
  const { user } = await requireAuthContext();
  if (!["owner", "admin"].includes(user.role)) throw forbidden("Only admins can map Discord roles");
  await requireTeamspaceManager(user, teamspaceId);
  const body = await parseBody(
    request,
    z.object({
      discordRoleId: z.string(),
      grantedRole: z.enum(["owner", "editor", "commenter", "viewer"]),
    }),
  );
  await setTeamspaceDiscordRole(teamspaceId, body.discordRoleId, body.grantedRole);
  return json({ ok: true });
});

export const DELETE = route(async (request, { params }) => {
  const { teamspaceId } = await params;
  const { user } = await requireAuthContext();
  if (!["owner", "admin"].includes(user.role)) throw forbidden("Only admins can map Discord roles");
  await requireTeamspaceManager(user, teamspaceId);
  const discordRoleId = new URL(request.url).searchParams.get("discordRoleId") ?? "";
  await removeTeamspaceDiscordRole(teamspaceId, discordRoleId);
  return json({ ok: true });
});
