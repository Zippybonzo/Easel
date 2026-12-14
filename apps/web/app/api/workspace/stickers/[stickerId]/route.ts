import { json, route } from "@/server/api/handler";
import { deleteSticker } from "@/server/integrations/stickers";
import { isWorkspaceAdmin, requireWorkspaceContext } from "@/server/tenancy/context";

export const DELETE = route(async (_request, { params }) => {
  const { stickerId } = await params;
  const ctx = await requireWorkspaceContext();
  await deleteSticker({
    workspaceId: ctx.workspace.id,
    id: stickerId,
    userId: ctx.user.id,
    isAdmin: isWorkspaceAdmin(ctx),
  });
  return json({ ok: true });
});
