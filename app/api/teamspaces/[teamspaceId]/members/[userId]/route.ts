import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { removeTeamspaceMember, setTeamspaceMember } from "@/server/db/queries/teamspaces";
import { z } from "zod";

export const PUT = route(async (request, { params }) => {
  const { teamspaceId, userId } = await params;
  const { user } = await requireAuthContext();
  const { role } = await parseBody(
    request,
    z.object({ role: z.enum(["owner", "editor", "commenter", "viewer"]) }),
  );
  await setTeamspaceMember(teamspaceId, userId, role, user.id);
  await invalidateSidebar();
  return json({ ok: true });
});

export const DELETE = route(async (_request, { params }) => {
  const { teamspaceId, userId } = await params;
  await requireAuthContext();
  await removeTeamspaceMember(teamspaceId, userId);
  await invalidateSidebar();
  return json({ ok: true });
});
