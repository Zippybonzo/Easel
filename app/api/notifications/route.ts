import { json, requireAuthContext, route } from "@/server/api/handler";
import { listNotifications, unreadCount } from "@/server/db/queries/notifications";

export const GET = route(async (request) => {
  const { user } = await requireAuthContext();
  const unreadOnly = new URL(request.url).searchParams.get("unread") === "1";
  return json({
    notifications: await listNotifications(user.id, unreadOnly),
    unread: await unreadCount(user.id),
  });
});
