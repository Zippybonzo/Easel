import { all } from "@/server/db/client";

export type Member = { id: string; name: string; username: string };

/** Active members of a workspace with display names, for templating and recipients. */
export async function workspaceMembers(workspaceId: string): Promise<Member[]> {
  const rows = await all<{
    id: string;
    name: string | null;
    username: string;
    nick: string | null;
  }>(
    `SELECT u.id AS id, u.global_name AS name, u.username AS username, m.discord_nick AS nick
     FROM workspace_members m JOIN users u ON u.id = m.user_id
     WHERE m.workspace_id = ? AND m.status = 'active' LIMIT 5000`,
    [workspaceId],
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.nick || r.name || r.username,
    username: r.username,
  }));
}
