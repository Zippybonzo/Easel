import { fetchGuildRoles } from "@/server/auth/discord";
import { listMembers, listRoleMappings } from "@/server/db/queries/workspace";
import { isWorkspaceAdmin } from "@/server/tenancy/context";
import { requireShellContext } from "@/server/tenancy/shell";
import { MembersSettings } from "@/ui/app/settings/members";

export const metadata = { title: "Members" };

export default async function MembersPage() {
  const auth = await requireShellContext();
  const admin = isWorkspaceAdmin(auth);
  const [members, mappings, guildRoles] = await Promise.all([
    listMembers(auth.workspace.id, { includeInactive: admin }),
    admin ? listRoleMappings(auth.workspace.id) : Promise.resolve([]),
    admin && auth.workspace.discordGuildId
      ? fetchGuildRoles(auth.workspace.discordGuildId).catch(() => [])
      : Promise.resolve([]),
  ]);
  return (
    <MembersSettings
      members={members.map((m: any) => ({
        id: m.id,
        name: m.discord_nick || m.global_name || m.username,
        username: m.username,
        avatarUrl: m.avatar_url,
        email: null,
        role: m.role,
        disabled: !!m.disabled,
        lastSeenAt: admin ? (m.last_active_at ?? m.last_seen_at) : null,
      }))}
      mappings={mappings}
      guildRoles={guildRoles}
      canManage={admin}
      isOwner={auth.role === "owner"}
    />
  );
}
