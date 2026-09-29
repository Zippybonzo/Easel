import { json, requireAuthContext, route } from "@/server/api/handler";
import { listMembers } from "@/server/db/queries/workspace";

export const GET = route(async (request) => {
  const { user } = await requireAuthContext();
  const url = new URL(request.url);
  const ids = url.searchParams.get("ids")?.split(",").filter(Boolean);
  const query = (url.searchParams.get("q") ?? "").toLowerCase();
  const members = await listMembers();
  const mapped = members
    .filter((m: any) => !m.disabled)
    .map((m: any) => ({
      id: m.id,
      name: m.global_name || m.username,
      username: m.username,
      avatarUrl: m.avatar_url,
      email: user.role === "guest" ? null : m.email,
      role: m.role,
      discordRoles: m.discord_roles_json ? JSON.parse(m.discord_roles_json) : [],
      lastSeenAt: m.last_seen_at,
    }))
    .filter((m) => (ids ? ids.includes(m.id) : true))
    .filter((m) => (query ? m.name.toLowerCase().includes(query) : true));
  return json({ users: mapped });
});
