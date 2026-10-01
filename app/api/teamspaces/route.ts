import { forbidden } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import {
  createTeamspace,
  listTeamspaces,
  teamspaceMemberList,
} from "@/server/db/queries/teamspaces";
import { requireIconFile } from "@/server/files";
import { visibleTeamspaceIds } from "@/server/permissions";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

export const GET = route(async () => {
  const ctx = await requireWorkspaceContext();
  const teamspaces = await listTeamspaces(ctx.workspace.id, await visibleTeamspaceIds(ctx));
  return json({
    teamspaces: await Promise.all(
      teamspaces.map(async (t) => ({ ...t, members: await teamspaceMemberList(t.id) })),
    ),
  });
});

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  if (ctx.role === "guest") throw forbidden("Guests cannot create teamspaces");
  const body = await parseBody(
    request,
    z.object({
      name: z.string().min(1).max(120),
      icon: z.string().optional(),
      description: z.string().optional(),
      access: z.enum(["open", "closed", "private"]).optional(),
      defaultRole: z.enum(["editor", "commenter", "viewer"]).optional(),
    }),
  );
  await requireIconFile(body.icon, ctx.user, ctx.workspace.id);
  const teamspace = await createTeamspace({
    ...body,
    actorId: ctx.user.id,
    workspaceId: ctx.workspace.id,
  });
  await invalidateSidebar();
  return json({ teamspace }, { status: 201 });
});
