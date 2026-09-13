import { forbidden } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { fetchGuildRoles } from "@/server/auth/discord";
import { env } from "@/server/cf";
import { listRoleMappings, removeRoleMapping, setRoleMapping } from "@/server/db/queries/workspace";
import { z } from "zod";

export const GET = route(async () => {
  const { user } = await requireAuthContext();
  if (!["owner", "admin"].includes(user.role)) throw forbidden();
  return json({
    mappings: await listRoleMappings(),
    guildRoles: await fetchGuildRoles(env().WORKSPACE_DISCORD_GUILD_ID),
  });
});

export const PUT = route(async (request) => {
  const { user } = await requireAuthContext();
  if (!["owner", "admin"].includes(user.role)) throw forbidden();
  const body = await parseBody(
    request,
    z.object({
      discordRoleId: z.string(),
      workspaceRole: z.enum(["owner", "admin", "member", "guest"]),
      label: z.string().optional(),
    }),
  );
  await setRoleMapping(body.discordRoleId, body.workspaceRole, body.label);
  return json({ ok: true });
});

export const DELETE = route(async (request) => {
  const { user } = await requireAuthContext();
  if (!["owner", "admin"].includes(user.role)) throw forbidden();
  await removeRoleMapping(new URL(request.url).searchParams.get("discordRoleId") ?? "");
  return json({ ok: true });
});
