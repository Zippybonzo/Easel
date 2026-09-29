import { listTeamspaces, teamspaceMemberList } from "@/server/db/queries/teamspaces";
import { listMembers } from "@/server/db/queries/workspace";
import { visibleTeamspaceIds } from "@/server/permissions";
import { isWorkspaceAdmin } from "@/server/tenancy/context";
import { requireShellContext } from "@/server/tenancy/shell";
import { TeamspaceSettings } from "@/ui/app/settings/teamspaces";

export const metadata = { title: "Teamspaces" };

export default async function TeamspacesPage() {
  const auth = await requireShellContext();
  const teamspaces = await listTeamspaces(auth.workspace.id, await visibleTeamspaceIds(auth));
  const withMembers = await Promise.all(
    teamspaces.map(async (t) => ({ ...t, members: await teamspaceMemberList(t.id) })),
  );
  const members = await listMembers(auth.workspace.id);
  return (
    <TeamspaceSettings
      teamspaces={withMembers}
      members={members.map((m: any) => ({
        id: m.id,
        name: m.global_name || m.username,
        avatarUrl: m.avatar_url,
      }))}
      canManage={isWorkspaceAdmin(auth)}
    />
  );
}
