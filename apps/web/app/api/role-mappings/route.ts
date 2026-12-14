import { json, parseBody, route } from "@/server/api/handler";
import { fetchGuildRoles } from "@/server/auth/discord";
import { listRoleMappings, removeRoleMapping, setRoleMapping } from "@/server/db/queries/workspace";
import { requireFeature } from "@/server/plans";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { z } from "zod";

export const GET = route(async () => {
  const ctx = await requireWorkspaceAdmin();
  return json({
    mappings: await listRoleMappings(ctx.workspace.id),
    guildRoles: ctx.workspace.discordGuildId
      ? (await fetchGuildRoles(ctx.workspace.discordGuildId)).map((r) => ({
          id: r.id,
          name: r.name,
          color: r.color,
          position: r.position,
        }))
      : [],
  });
});

export const PUT = route(async (request) => {
  const ctx = await requireWorkspaceAdmin();
  await requireFeature(ctx.workspace, "role_mappings");
  const body = await parseBody(
    request,
    z.object({
      discordRoleId: z.string().regex(/^\d{5,25}$/),
      workspaceRole: z.enum(["admin", "member", "guest"]),
      label: z.string().max(100).optional(),
    }),
  );
  await setRoleMapping(
    ctx.workspace.id,
    body.discordRoleId,
    body.workspaceRole,
    body.label,
    ctx.user.id,
  );
  return json({ ok: true });
});

export const DELETE = route(async (request) => {
  const ctx = await requireWorkspaceAdmin();
  await removeRoleMapping(
    ctx.workspace.id,
    new URL(request.url).searchParams.get("discordRoleId") ?? "",
  );
  return json({ ok: true });
});
