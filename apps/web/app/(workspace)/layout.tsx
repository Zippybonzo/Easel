import { AiProvider } from "@/ai/context";
import { resolveAi, toClientState } from "@/server/ai/config";
import { canSetAvatar } from "@/server/auth/avatar";
import { getAuth } from "@/server/auth/current-user";
import { unreadCount } from "@/server/db/queries/notifications";
import { sidebarTree } from "@/server/db/queries/sidebar";
import { resolveShellWorkspace } from "@/server/tenancy/shell";
import { viewerFormat } from "@/server/user-format";
import { INSPECT_BANNER_HEIGHT, InspectBanner } from "@/ui/app/inspect-banner";
import { WorkspaceProvider } from "@/ui/app/providers";
import { Shell } from "@/ui/app/shell";
import { RememberWorkspace } from "@/ui/auth/remember-workspace";
import { ChatProvider } from "@/ui/chat/store";
import { StatusDialogHost } from "@/ui/profile/status-dialog-host";
import { desktopBridgeVersion } from "@easel/desktop-bridge";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  // The workspace lookup resolves its own session (shared per request), so start it beside the
  // auth check; the path-to-workspace read inside it no longer waits for the session first.
  const [auth, ctx, requestHeaders] = await Promise.all([
    getAuth(),
    resolveShellWorkspace(),
    headers(),
  ]);
  if (!auth) {
    // Keep the page they came for, so signing in lands there instead of on Home.
    const path = requestHeaders.get("x-easel-path") ?? "/";
    redirect(path === "/" ? "/login" : `/login?redirect=${encodeURIComponent(path)}`);
  }
  if (!ctx) redirect("/welcome");

  const [tree, unread, viewer, ai] = await Promise.all([
    sidebarTree(ctx),
    unreadCount(auth.user.id, ctx.workspace.id),
    viewerFormat(auth.user.id, ctx.workspace.settingsJson.startWeekOn),
    // One row read, cached in the isolate; without it every AI affordance would flash in late.
    resolveAi(ctx.workspace.id, ctx.role),
  ]);

  const name = auth.user.globalName || auth.user.username;
  const shell = (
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
        localAccount: canSetAvatar(auth.user),
      }}
      workspace={{
        id: ctx.workspace.id,
        slug: ctx.workspace.slug,
        name: ctx.workspace.name,
        iconFileId: ctx.workspace.iconFileId,
        guildIcon: ctx.workspace.discordGuildIcon,
        // The week as this person sees it: their setting, or (Automatic) their browser's.
        startWeekOn: viewer.format.weekStart,
        spellcheck: ctx.workspace.settingsJson.spellcheckEnabled !== false,
        chat: ctx.workspace.settingsJson.chatEnabled !== false,
      }}
      format={viewer.format}
      formatPrefs={viewer.prefs}
      initialUnread={unread}
    >
      <RememberWorkspace name={ctx.workspace.name} />
      <AiProvider initial={toClientState(ai)}>
        <ChatProvider>
          {/* Easel Desktop 2+ shows one sidebar beside its tabs (packages/desktop-bridge). */}
          <Shell
            tree={tree}
            desktopApp={desktopBridgeVersion(requestHeaders.get("user-agent")) >= 2}
          >
            {children}
          </Shell>
          <StatusDialogHost />
        </ChatProvider>
      </AiProvider>
    </WorkspaceProvider>
  );

  const inspect = auth.user.inspect;
  if (!inspect) return shell;

  return (
    <div style={{ "--easel-banner-height": `${INSPECT_BANNER_HEIGHT}px` } as React.CSSProperties}>
      <InspectBanner
        subjectName={name}
        workspaceName={ctx.workspace.name}
        expiresAt={inspect.expiresAt}
      />
      {shell}
    </div>
  );
}
