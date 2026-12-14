import { adminOrNotFound } from "@/server/admin/guard";
import { pendingRequestCount } from "@/server/admin/requests";
import { first } from "@/server/db/client";
import { unreadCount } from "@/server/db/queries/notifications";
import { sidebarTree } from "@/server/db/queries/sidebar";
import { resolveShellWorkspace } from "@/server/tenancy/shell";
import { AdminAccessProvider } from "@/ui/admin/access";
import { AdminFrame, AdminStandalone } from "@/ui/admin/shell";
import { WorkspaceProvider } from "@/ui/app/providers";
import { Shell } from "@/ui/app/shell";

export const metadata = {
  title: { default: "Admin console", template: "%s · Admin console" },
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

/**
 * The admin console lives inside the app: the same sidebar, switcher and Inbox as the workspace
 * the admin was in, with the console's sections in the main column. An admin with no workspace
 * (break-glass access) gets the console on its own.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await adminOrNotFound();
  const [ctx, pending, mailPending] = await Promise.all([
    admin.user.inspect ? Promise.resolve(null) : resolveShellWorkspace(admin),
    pendingRequestCount(),
    first<{ n: number }>(
      "SELECT COUNT(*) AS n FROM mail_accounts WHERE kind = 'worker' AND status = 'pending'",
    )
      .then((r) => r?.n ?? 0)
      .catch(() => 0),
  ]);
  const name = admin.user.globalName || admin.user.username;
  if (!ctx)
    return (
      <AdminAccessProvider role={admin.adminRole}>
        <AdminStandalone pending={pending} mailPending={mailPending} userName={name}>
          {children}
        </AdminStandalone>
      </AdminAccessProvider>
    );
  const [tree, unread] = await Promise.all([
    sidebarTree(ctx),
    unreadCount(admin.user.id, ctx.workspace.id),
  ]);
  return (
    <WorkspaceProvider
      key={ctx.workspace.id}
      user={{
        id: admin.user.id,
        name,
        username: admin.user.username,
        avatarUrl: admin.user.avatarUrl,
        email: admin.user.email,
        role: ctx.role,
        color: admin.user.color,
      }}
      workspace={{
        id: ctx.workspace.id,
        slug: ctx.workspace.slug,
        name: ctx.workspace.name,
        iconFileId: ctx.workspace.iconFileId,
        guildIcon: ctx.workspace.discordGuildIcon,
        startWeekOn: ctx.workspace.settingsJson.startWeekOn,
        spellcheck: ctx.workspace.settingsJson.spellcheckEnabled !== false,
      }}
      initialUnread={unread}
    >
      <Shell tree={tree}>
        <AdminAccessProvider role={admin.adminRole}>
          <AdminFrame pending={pending} mailPending={mailPending}>
            {children}
          </AdminFrame>
        </AdminAccessProvider>
      </Shell>
    </WorkspaceProvider>
  );
}
