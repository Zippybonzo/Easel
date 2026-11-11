import { forbidden } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { createNotification } from "@/server/db/queries/notifications";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { setTeamspaceMember, teamspaceOwnerIds } from "@/server/db/queries/teamspaces";
import { loadTeamspaceActor } from "@/server/permissions/teamspace-access";
import { joinOutcome } from "@/server/permissions/teamspace-rules";
import { rateLimit } from "@/server/rate-limit";

export const POST = route(async (_request, { params }) => {
  const { teamspaceId } = await params;
  const { user } = await requireAuthContext();
  const { teamspace, actor } = await loadTeamspaceActor(user, teamspaceId);
  if (teamspace.archived) throw forbidden("This teamspace is archived");
  const outcome = joinOutcome(actor, teamspace.access);
  if (outcome === "forbidden") throw forbidden("You cannot join this teamspace");
  if (outcome === "member") return json({ status: "member" });
  if (outcome === "join") {
    await setTeamspaceMember(teamspaceId, user.id, teamspace.defaultRole, user.id);
    await invalidateSidebar();
    return json({ status: "joined" });
  }
  if (!(await rateLimit(`teamspace-join:${user.id}:${teamspaceId}`, 3, 86400)).ok)
    return json({ status: "requested" });
  const name = user.globalName || user.username;
  await Promise.all(
    (await teamspaceOwnerIds(teamspaceId)).map((ownerId) =>
      createNotification({
        userId: ownerId,
        kind: "access_request",
        workspaceId: teamspace.workspaceId,
        actorId: user.id,
        payload: { teamspaceId, snippet: `${name} asked to join ${teamspace.name}` },
      }).catch(() => null),
    ),
  );
  return json({ status: "requested" });
});
