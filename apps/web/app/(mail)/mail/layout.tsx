import { AiProvider } from "@/ai/context";
import { resolveAi, toClientState } from "@/server/ai/config";
import { getAuth } from "@/server/auth/current-user";
import { unreadCount } from "@/server/db/queries/notifications";
import { resolveShellWorkspace } from "@/server/tenancy/shell";
import { viewerFormat } from "@/server/user-format";
import { DesktopModeProvider } from "@/ui/app/desktop-mode";
import { WorkspaceProvider } from "@/ui/app/providers";
import { desktopBridgeVersion } from "@easel/desktop-bridge";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

export const metadata = { title: { default: "Mail", template: "%s · Mail" } };
export const dynamic = "force-dynamic";

/**
 * Mail is its own app, like the admin console: it sits outside any one workspace's chrome and
 * follows the person. The workspace they were last in stays the "current" one (for the way
 * back, AI settings and the API header); the mail itself lives in their Mail database, which
 * the server finds from the person, wherever they open it.
 */
export default async function MailLayout({ children }: { children: React.ReactNode }) {
  const [auth, ctx, requestHeaders] = await Promise.all([
    getAuth(),
    resolveShellWorkspace(),
    headers(),
  ]);
  if (!auth) {
    const path = requestHeaders.get("x-easel-path") ?? "/mail";
    redirect(`/login?redirect=${encodeURIComponent(path)}`);
  }
  if (!ctx) redirect("/welcome");

  const [unread, viewer, ai] = await Promise.all([
    unreadCount(auth.user.id, ctx.workspace.id),
    viewerFormat(auth.user.id, ctx.workspace.settingsJson.startWeekOn),
    resolveAi(ctx.workspace.id, ctx.role),
  ]);
  const name = auth.user.globalName || auth.user.username;
  return (
    <WorkspaceProvider
      key={ctx.workspace.id}
      user={{
        id: auth.user.id,
        name,
        username: auth.user.username,
        avatarUrl: auth.user.avatarUrl,
        email: auth.user.email,
        role: ctx.role,
        color: auth.user.color,
      }}
      workspace={{
        id: ctx.workspace.id,
        slug: ctx.workspace.slug,
        name: ctx.workspace.name,
        iconFileId: ctx.workspace.iconFileId,
        guildIcon: ctx.workspace.discordGuildIcon,
        startWeekOn: viewer.format.weekStart,
        spellcheck: ctx.workspace.settingsJson.spellcheckEnabled !== false,
      }}
      format={viewer.format}
      formatPrefs={viewer.prefs}
      initialUnread={unread}
    >
      {/* In Easel Desktop 2+, Mail's sidebar has a view of its own (src/ui/mail/app/desktop.tsx). */}
      <DesktopModeProvider
        value={desktopBridgeVersion(requestHeaders.get("user-agent")) >= 2 ? "tab" : "web"}
      >
        <AiProvider initial={toClientState(ai)}>{children}</AiProvider>
      </DesktopModeProvider>
    </WorkspaceProvider>
  );
}
