import { json, route } from "@/server/api/handler";
import { revokeFeed } from "@/server/calendar/feeds";
import { isWorkspaceAdmin, requireWorkspaceContext } from "@/server/tenancy/context";

export const DELETE = route(async (_request, { params }) => {
  const { feedId } = await params;
  const ctx = await requireWorkspaceContext();
  await revokeFeed({
    workspaceId: ctx.workspace.id,
    userId: ctx.user.id,
    feedId,
    admin: isWorkspaceAdmin(ctx),
  });
  return json({ ok: true });
});
