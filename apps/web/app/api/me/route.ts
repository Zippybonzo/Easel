import { json, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { unreadCount } from "@/server/db/queries/notifications";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { platformAdminKind } from "@/server/tenancy/platform";
import { listUserWorkspaces } from "@/server/tenancy/workspaces";

export const GET = route(async () => {
  const auth = await getAuth();
  if (!auth) return json({ user: null });
  const [memberships, current, adminKind] = await Promise.all([
    listUserWorkspaces(auth.user.id),
    requireWorkspaceContext().catch(() => null),
    auth.tokenWorkspaceId ? Promise.resolve(null) : platformAdminKind(auth.user),
  ]);
  return json({
    user: {
      id: auth.user.id,
      name: auth.user.globalName || auth.user.username,
      username: auth.user.username,
      avatarUrl: auth.user.avatarUrl,
      email: auth.user.email,
      role: current?.role ?? null,
      color: auth.user.color,
      platformAdmin: !!adminKind,
    },
    workspace: current
      ? {
          id: current.workspace.id,
          slug: current.workspace.slug,
          name: current.workspace.name,
          iconFileId: current.workspace.iconFileId,
          startWeekOn: current.workspace.settingsJson.startWeekOn,
        }
      : null,
    workspaces: auth.tokenWorkspaceId
      ? []
      : memberships.map((m) => ({
          id: m.workspace.id,
          slug: m.workspace.slug,
          name: m.workspace.name,
          iconFileId: m.workspace.iconFileId,
          guildIcon: m.workspace.discordGuildIcon,
          status: m.workspace.status,
          role: m.membership.role,
          membershipStatus: m.membership.status,
          membershipReason: m.membership.statusReason,
        })),
    unread: current ? await unreadCount(auth.user.id, current.workspace.id) : 0,
  });
});
