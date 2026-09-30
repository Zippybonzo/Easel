import { json, route } from "@/server/api/handler";
import { listMembers } from "@/server/db/queries/workspace";
import { isWorkspaceAdmin, requireWorkspaceContext } from "@/server/tenancy/context";
import { seatUsage } from "@/server/tenancy/invites";

export const GET = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const admin = isWorkspaceAdmin(ctx);
  const url = new URL(request.url);
  const ids = url.searchParams.get("ids")?.split(",").filter(Boolean);
  const query = (url.searchParams.get("q") ?? "").toLowerCase();
  const includeInactive = admin && url.searchParams.get("all") === "1";
  const members = await listMembers(ctx.workspace.id, { includeInactive });
  const mapped = members
    .map((m) => ({
      id: m.id,
      name: m.discord_nick || m.global_name || m.username,
      username: m.username,
      avatarUrl: m.avatar_url,
      email: null,
      role: m.role,
      roleSource: admin ? m.role_source : undefined,
      status: m.status,
      statusReason: admin ? m.status_reason : undefined,
      guest: m.source === "invite",
      discordRoles: admin && m.discord_roles_json ? JSON.parse(m.discord_roles_json) : [],
      lastSeenAt: admin ? (m.last_active_at ?? m.last_seen_at) : undefined,
    }))
    .filter((m) => (ids ? ids.includes(m.id) : true))
    .filter((m) =>
      query
        ? m.name.toLowerCase().includes(query) || m.username.toLowerCase().includes(query)
        : true,
    );
  return json({ users: mapped, seats: admin ? await seatUsage(ctx.workspace.id) : undefined });
});
