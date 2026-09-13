import { getAuth } from "@/server/auth/current-user";
import { unreadCount } from "@/server/db/queries/notifications";
import { sidebarTree } from "@/server/db/queries/sidebar";
import { getWorkspace } from "@/server/db/queries/workspace";
import { WorkspaceProvider } from "@/ui/app/providers";
import { Shell } from "@/ui/app/shell";
import { redirect } from "next/navigation";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const auth = await getAuth();
  if (!auth) redirect("/login");

  const [workspace, tree, unread] = await Promise.all([
    getWorkspace(),
    sidebarTree(auth.user),
    unreadCount(auth.user.id),
  ]);

  return (
    <WorkspaceProvider
      user={{
        id: auth.user.id,
        name: auth.user.globalName || auth.user.username,
        username: auth.user.username,
        avatarUrl: auth.user.avatarUrl,
        email: auth.user.email,
        role: auth.user.role,
        color: auth.user.color,
      }}
      workspace={{
        id: workspace.id,
        name: workspace.name,
        iconFileId: workspace.iconFileId,
        startWeekOn: workspace.settingsJson.startWeekOn,
      }}
      initialUnread={unread}
    >
      <Shell tree={tree}>{children}</Shell>
    </WorkspaceProvider>
  );
}
