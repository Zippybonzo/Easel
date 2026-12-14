import { BOT_AGENT, BOT_AGENT_ID } from "@/lib/chat/automations";
import type { ChatAgent, ChatPerson } from "@/lib/chat/types";
import { all } from "../db/client";
import { chunked, placeholders } from "../db/in-list";

/** People and agents by id, for drawing messages. Unknown ids are simply left out. */

export const EASEL_AGENT: ChatAgent = { id: "easel", name: "Easel Agent", icon: null };

export async function peopleById(ids: Iterable<string>): Promise<Record<string, ChatPerson>> {
  const unique = [...new Set(ids)].filter(Boolean);
  const out: Record<string, ChatPerson> = {};
  for (const part of chunked(unique)) {
    const rows = await all<{
      id: string;
      username: string;
      global_name: string | null;
      avatar_url: string | null;
      color: string;
    }>(
      `SELECT id, username, global_name, avatar_url, color FROM users WHERE id IN (${placeholders(part)})`,
      part,
    );
    for (const r of rows)
      out[r.id] = {
        id: r.id,
        name: r.global_name || r.username,
        avatarUrl: r.avatar_url,
        color: r.color,
      };
  }
  return out;
}

export async function agentsById(
  workspaceId: string,
  ids: Iterable<string>,
): Promise<Record<string, ChatAgent>> {
  const unique = [...new Set(ids)].filter(Boolean);
  const out: Record<string, ChatAgent> = {};
  if (unique.includes("easel")) out.easel = EASEL_AGENT;
  if (unique.includes(BOT_AGENT_ID)) out[BOT_AGENT_ID] = { ...BOT_AGENT };
  const custom = unique.filter((id) => id !== "easel" && id !== BOT_AGENT_ID);
  for (const part of chunked(custom)) {
    const rows = await all<{ id: string; name: string; icon: string | null }>(
      `SELECT id, name, icon FROM ai_agents WHERE workspace_id = ? AND id IN (${placeholders(part)})`,
      [workspaceId, ...part],
    );
    for (const r of rows) out[r.id] = { id: r.id, name: r.name, icon: r.icon };
  }
  return out;
}

/** Active members of the workspace, among these ids. */
export async function activeWorkspaceMembers(
  workspaceId: string,
  ids: string[],
): Promise<Set<string>> {
  const found = new Set<string>();
  for (const part of chunked([...new Set(ids)])) {
    const rows = await all<{ user_id: string }>(
      `SELECT user_id FROM workspace_members WHERE workspace_id = ? AND status = 'active' AND role <> 'guest' AND user_id IN (${placeholders(part)})`,
      [workspaceId, ...part],
    );
    for (const r of rows) found.add(r.user_id);
  }
  return found;
}

/** Everyone who can chat in a workspace (active members, not guests), by name. */
export async function workspacePeople(workspaceId: string): Promise<ChatPerson[]> {
  const rows = await all<{
    id: string;
    username: string;
    global_name: string | null;
    avatar_url: string | null;
    color: string;
  }>(
    `SELECT u.id, u.username, u.global_name, u.avatar_url, u.color
       FROM workspace_members m JOIN users u ON u.id = m.user_id
      WHERE m.workspace_id = ? AND m.status = 'active' AND m.role <> 'guest'
      ORDER BY COALESCE(u.global_name, u.username) COLLATE NOCASE LIMIT 2000`,
    [workspaceId],
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.global_name || r.username,
    avatarUrl: r.avatar_url,
    color: r.color,
  }));
}
