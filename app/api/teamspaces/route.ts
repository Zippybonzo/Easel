import { forbidden } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import {
  createTeamspace,
  listTeamspaces,
  teamspaceMemberList,
} from "@/server/db/queries/teamspaces";
import { visibleTeamspaceIds } from "@/server/permissions";
import { z } from "zod";

export const GET = route(async () => {
  const { user } = await requireAuthContext();
  const teamspaces = await listTeamspaces(await visibleTeamspaceIds(user));
  return json({
    teamspaces: await Promise.all(
      teamspaces.map(async (t) => ({ ...t, members: await teamspaceMemberList(t.id) })),
    ),
  });
});

export const POST = route(async (request) => {
  const { user } = await requireAuthContext();
  if (user.role === "guest") throw forbidden("Guests cannot create teamspaces");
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
  const teamspace = await createTeamspace({ ...body, actorId: user.id });
  await invalidateSidebar();
  return json({ teamspace }, { status: 201 });
});
