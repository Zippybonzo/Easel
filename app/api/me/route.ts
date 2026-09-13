import { json, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { unreadCount } from "@/server/db/queries/notifications";
import { getWorkspace } from "@/server/db/queries/workspace";

export const GET = route(async () => {
  const auth = await getAuth();
  if (!auth) return json({ user: null });
  const workspace = await getWorkspace();
  return json({
    user: {
      id: auth.user.id,
      name: auth.user.globalName || auth.user.username,
      username: auth.user.username,
      avatarUrl: auth.user.avatarUrl,
      email: auth.user.email,
      role: auth.user.role,
      color: auth.user.color,
    },
    workspace: {
      id: workspace.id,
      name: workspace.name,
      iconFileId: workspace.iconFileId,
      startWeekOn: workspace.settingsJson.startWeekOn,
    },
    unread: await unreadCount(auth.user.id),
  });
});
