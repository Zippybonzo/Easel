import { workspacePath } from "@/lib/paths";
import { onlyVisible } from "@/server/db/queries/pages";
import { teamspaceRecentEdits, teamspaceTopLevel } from "@/server/db/queries/sidebar";
import { getTeamspace, teamspaceMemberList } from "@/server/db/queries/teamspaces";
import { resolveTeamspacePermission } from "@/server/permissions/targets";
import { canManageTeamspace, joinOutcome } from "@/server/permissions/teamspace-rules";
import { requireShellContext } from "@/server/tenancy/shell";
import { BrowseTeamspacesButton, NotFoundChrome } from "@/ui/app/not-found-chrome";
import { PageChrome } from "@/ui/app/shell";
import { TeamspaceHome } from "@/ui/app/teamspace-home";
import { Button } from "@/ui/button";
import type { PageIconValue } from "@/ui/page-icon";
import { StatusScreen } from "@/ui/status-screen";
import Link from "next/link";

export const metadata = { title: "Teamspace" };

/**
 * A teamspace's icon string ("🎨", "lucide:name:color" or "file:id") as a page icon, so its
 * breadcrumb carries the icon the way a page's does.
 */
function crumbIcon(icon: string | null | undefined): PageIconValue {
  if (!icon) return null;
  if (icon.startsWith("lucide:")) {
    const rest = icon.slice(7);
    const sep = rest.lastIndexOf(":");
    const color = sep > 0 ? rest.slice(sep + 1) : "default";
    return {
      type: "lucide",
      name: sep > 0 ? rest.slice(0, sep) : rest,
      color: color === "default" ? undefined : color,
    };
  }
  if (icon.startsWith("file:")) return { type: "file", fileId: icon.slice(5) };
  return { type: "emoji", emoji: icon };
}

export default async function TeamspaceHomePage({
  params,
}: {
  params: Promise<{ teamspaceId: string }>;
}) {
  const { teamspaceId } = await params;
  const ctx = await requireShellContext();
  const teamspace = await getTeamspace(teamspaceId);
  if (
    !teamspace ||
    teamspace.archived ||
    teamspace.workspaceId !== ctx.workspace.id ||
    (await resolveTeamspacePermission(ctx.user, teamspaceId)) === "none"
  )
    // Says "teamspace", not "page", and says nothing about whether this one exists.
    return (
      <>
        <title>Teamspace not found · Easel</title>
        <NotFoundChrome title="Teamspace not found" />
        <StatusScreen
          inShell
          title="Teamspace not found"
          description="It may have been archived or deleted, or it’s private and you’re not in it. Ask someone in it to add you."
          actions={
            <>
              <BrowseTeamspacesButton />
              <Button asChild variant="outline">
                <Link href={workspacePath(ctx.workspace.slug)}>Go home</Link>
              </Button>
            </>
          }
        />
      </>
    );
  const [members, top, edits] = await Promise.all([
    teamspaceMemberList(teamspaceId),
    teamspaceTopLevel(teamspaceId, teamspace.settings),
    teamspaceRecentEdits(teamspaceId, 8),
  ]);
  const visibleTop = ctx.role === "guest" ? await onlyVisible(ctx.user, top) : top;
  const recent = await onlyVisible(ctx.user, edits);
  const myRole = members.find((m: { user_id: string }) => m.user_id === ctx.user.id)?.role ?? null;
  const actor = { workspaceRole: ctx.role, membershipRole: myRole };
  const href = workspacePath(ctx.workspace.slug, `teamspaces/${teamspaceId}`);
  return (
    <>
      <PageChrome
        breadcrumbs={[
          { id: teamspaceId, title: teamspace.name, icon: crumbIcon(teamspace.icon), href },
        ]}
        meta={null}
      />
      <TeamspaceHome
        teamspace={{
          id: teamspace.id,
          name: teamspace.name,
          icon: teamspace.icon,
          description: teamspace.description,
          access: teamspace.access,
          settings: teamspace.settings,
        }}
        members={members.map((m: any) => ({
          id: m.user_id,
          name: m.global_name || m.username,
          avatarUrl: m.avatar_url,
          role: m.role,
        }))}
        pages={visibleTop}
        recent={recent}
        canManage={canManageTeamspace(actor)}
        join={joinOutcome(actor, teamspace.access)}
      />
    </>
  );
}
