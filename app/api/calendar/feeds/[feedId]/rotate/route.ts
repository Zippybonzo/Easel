import { json, route } from "@/server/api/handler";
import { rotateFeed } from "@/server/calendar/feeds";
import { isWorkspaceAdmin, requireWorkspaceContext } from "@/server/tenancy/context";

export const POST = route(async (_request, { params }) => {
  const { feedId } = await params;
  const ctx = await requireWorkspaceContext();
  const rotated = await rotateFeed({
    workspaceId: ctx.workspace.id,
    userId: ctx.user.id,
    feedId,
    admin: isWorkspaceAdmin(ctx),
  });
  return json({ id: rotated.id, url: rotated.url });
});
