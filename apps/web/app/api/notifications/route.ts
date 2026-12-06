import { json, route } from "@/server/api/handler";
import { listNotifications, unreadCount } from "@/server/db/queries/notifications";
import { requireWorkspaceContext } from "@/server/tenancy/context";

export const GET = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const unreadOnly = new URL(request.url).searchParams.get("unread") === "1";
  return json({
    notifications: await listNotifications(ctx.user.id, ctx.workspace.id, unreadOnly),
    unread: await unreadCount(ctx.user.id, ctx.workspace.id),
  });
});
