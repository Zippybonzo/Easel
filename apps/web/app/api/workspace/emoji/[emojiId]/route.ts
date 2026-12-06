import { json, route } from "@/server/api/handler";
import { deleteEmoji } from "@/server/integrations/emoji";
import { isWorkspaceAdmin, requireWorkspaceContext } from "@/server/tenancy/context";

export const DELETE = route(async (_request, { params }) => {
  const { emojiId } = await params;
  const ctx = await requireWorkspaceContext();
  await deleteEmoji({
    workspaceId: ctx.workspace.id,
    id: emojiId,
    userId: ctx.user.id,
    isAdmin: isWorkspaceAdmin(ctx),
  });
  return json({ ok: true });
});
