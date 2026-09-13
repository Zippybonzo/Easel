import { getAuth } from "@/server/auth/current-user";
import { fetchGuildRoles } from "@/server/auth/discord";
import { env } from "@/server/cf";
import { listMembers, listRoleMappings } from "@/server/db/queries/workspace";
import { MembersSettings } from "@/ui/app/settings/members";

export const metadata = { title: "Members" };

export default async function MembersPage() {
  const auth = await getAuth();
  if (!auth) return null;
  const [members, mappings, guildRoles] = await Promise.all([
    listMembers(),
    listRoleMappings(),
    fetchGuildRoles(env().WORKSPACE_DISCORD_GUILD_ID).catch(() => []),
  ]);
  return (
    <MembersSettings
      members={members.map((m: any) => ({
        id: m.id,
        name: m.global_name || m.username,
        username: m.username,
        avatarUrl: m.avatar_url,
        email: m.email,
        role: m.role,
        disabled: !!m.disabled,
        lastSeenAt: m.last_seen_at,
      }))}
      mappings={mappings}
      guildRoles={guildRoles}
      canManage={["owner", "admin"].includes(auth.user.role)}
      isOwner={auth.user.role === "owner"}
    />
  );
}
