import { notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { removeTeamspaceMember, setTeamspaceMember } from "@/server/db/queries/teamspaces";
import { users } from "@/server/db/schema";
import { requireTeamspaceManager } from "@/server/permissions/targets";
import { eq } from "drizzle-orm";
import { z } from "zod";

export const PUT = route(async (request, { params }) => {
  const { teamspaceId, userId } = await params;
  const { user } = await requireAuthContext();
  await requireTeamspaceManager(user, teamspaceId);
  const { role } = await parseBody(
    request,
    z.object({ role: z.enum(["owner", "editor", "commenter", "viewer"]) }),
  );
  const member = await db().query.users.findFirst({ where: eq(users.id, userId) });
  if (!member || member.disabled) throw notFound("Member not found");
  await setTeamspaceMember(teamspaceId, userId, role, user.id);
  await invalidateSidebar();
  return json({ ok: true });
});

export const DELETE = route(async (_request, { params }) => {
  const { teamspaceId, userId } = await params;
  const { user } = await requireAuthContext();
  if (userId !== user.id) await requireTeamspaceManager(user, teamspaceId);
  await removeTeamspaceMember(teamspaceId, userId);
  await invalidateSidebar();
  return json({ ok: true });
});
