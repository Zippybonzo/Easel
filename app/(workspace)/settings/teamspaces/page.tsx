import { getAuth } from "@/server/auth/current-user";
import { listTeamspaces, teamspaceMemberList } from "@/server/db/queries/teamspaces";
import { listMembers } from "@/server/db/queries/workspace";
import { visibleTeamspaceIds } from "@/server/permissions";
import { TeamspaceSettings } from "@/ui/app/settings/teamspaces";

export const metadata = { title: "Teamspaces" };

export default async function TeamspacesPage() {
  const auth = await getAuth();
  if (!auth) return null;
  const teamspaces = await listTeamspaces(await visibleTeamspaceIds(auth.user));
  const withMembers = await Promise.all(
    teamspaces.map(async (t) => ({ ...t, members: await teamspaceMemberList(t.id) })),
  );
  const members = await listMembers();
  return (
    <TeamspaceSettings
      teamspaces={withMembers}
      members={members.map((m: any) => ({
        id: m.id,
        name: m.global_name || m.username,
        avatarUrl: m.avatar_url,
      }))}
      canManage={["owner", "admin"].includes(auth.user.role)}
    />
  );
}
