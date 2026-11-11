import { json, route } from "@/server/api/handler";
import { all } from "@/server/db/client";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { policyOf } from "@/server/workspace-policy";

type Row = {
  id: string;
  name: string;
  icon: string | null;
  description: string | null;
  access: string;
  default_role: string;
  archived: number;
  created_at: string;
  updated_at: string;
  members: number;
  pages: number;
};

type OwnerRow = {
  teamspace_id: string;
  user_id: string;
  username: string;
  global_name: string | null;
  avatar_url: string | null;
};

export const GET = route(async () => {
  const ctx = await requireWorkspaceAdmin();
  const [rows, owners] = await Promise.all([
    all<Row>(
      `SELECT t.id, t.name, t.icon, t.description, t.access, t.default_role, t.archived, t.created_at, t.updated_at,
              (SELECT COUNT(*) FROM teamspace_members m
                 JOIN workspace_members wm ON wm.user_id = m.user_id AND wm.workspace_id = t.workspace_id AND wm.status = 'active'
               WHERE m.teamspace_id = t.id) AS members,
              (SELECT COUNT(*) FROM pages p WHERE p.teamspace_id = t.id AND p.archived = 0 AND p.parent_type = 'teamspace') AS pages
       FROM teamspaces t WHERE t.workspace_id = ? ORDER BY t.archived, t.sort_index`,
      [ctx.workspace.id],
    ),
    all<OwnerRow>(
      `SELECT m.teamspace_id, m.user_id, u.username, u.global_name, u.avatar_url
       FROM teamspace_members m
       JOIN teamspaces t ON t.id = m.teamspace_id
       JOIN users u ON u.id = m.user_id
       JOIN workspace_members wm ON wm.user_id = m.user_id AND wm.workspace_id = t.workspace_id AND wm.status = 'active'
       WHERE t.workspace_id = ? AND m.role = 'owner'`,
      [ctx.workspace.id],
    ),
  ]);
  const policy = policyOf(ctx.workspace.settingsJson);
  return json({
    teamspaces: rows.map((r) => ({
      id: r.id,
      name: r.name,
      icon: r.icon,
      description: r.description,
      access: r.access,
      defaultRole: r.default_role,
      archived: !!r.archived,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      memberCount: r.members,
      pageCount: r.pages,
      isDefault: policy.defaultTeamspaceIds.includes(r.id),
      owners: owners
        .filter((o) => o.teamspace_id === r.id)
        .map((o) => ({
          id: o.user_id,
          name: o.global_name || o.username,
          avatarUrl: o.avatar_url,
        })),
    })),
    policy: {
      teamspaceCreation: policy.teamspaceCreation,
      defaultTeamspaceIds: policy.defaultTeamspaceIds,
    },
  });
});
