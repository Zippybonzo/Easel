import { json, route } from "@/server/api/handler";
import { requireInviteManager, revokeInvite } from "@/server/tenancy/invites";

export const DELETE = route(async (_request, { params }) => {
  const { pageId, inviteId } = await params;
  const ctx = await requireInviteManager(pageId);
  await revokeInvite(ctx.workspace.id, pageId, inviteId);
  return json({ ok: true });
});
