import { all } from "../../../db/client";
import { visibleTeamspaceIds } from "../../../permissions/resolve";
import { getWorkspaceById } from "../../../tenancy/workspaces";
import type { AgentTool, ToolContext } from "../types";
import { ToolError } from "./access";

/**
 * Looking people up. `find_people` answers "who is Sam?", "who owns this?" and gives the agent
 * the ids and exact names it needs to assign a row, mention someone in a comment (`@Name`) or
 * notify them. It matches names the way `notify` and `add_comment` do (full name or username, a
 * prefix at the start of a word), and goes a little further by also finding a name anywhere in
 * the full name, so “Lovelace” finds “Ada Lovelace”.
 *
 * It lists active members only, never shows an email address, and shows a person's teamspaces
 * only when the person asking can see those teamspaces and the run may use them (not excluded
 * by the workspace, inside a custom agent's scope).
 */

const MAX_RESULTS = 25;
const DEFAULT_RESULTS = 10;

const str = (v: unknown, max = 2000): string =>
  typeof v === "string" ? v.trim().slice(0, max) : "";

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * The teamspaces this run may mention: ones the person can see, minus the workspace's excluded
 * teamspaces, and, for a scoped agent, only those it was given.
 */
export async function usableTeamspaceIds(ctx: ToolContext): Promise<Set<string>> {
  const workspace = await getWorkspaceById(ctx.workspaceId);
  if (!workspace || ctx.actor.role === "guest") return new Set();
  const visible = await visibleTeamspaceIds({
    user: ctx.actor.user,
    workspace: { id: workspace.id, settingsJson: workspace.settingsJson },
    role: ctx.actor.role,
  });
  const excluded = new Set(ctx.ai.settings.permissions.excludedTeamspaceIds);
  const scope = ctx.scope ? new Set(ctx.scope.teamspaceIds) : null;
  return new Set(visible.filter((id) => !excluded.has(id) && (!scope || scope.has(id))));
}

type Row = {
  id: string;
  username: string;
  global_name: string | null;
  role: string;
};

export const findPeopleTool: AgentTool = {
  name: "find_people",
  defer: true,
  group: "People and messages",
  summary: "Look up a member by name to assign, @mention or identify them",
  description:
    "Looks up active workspace members by name or username: id, display name, role and the teamspaces they’re in that you can see. With no query, lists members. Use it to assign someone, @mention them in a comment (write the `mention` text as given), or answer who someone is.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "Part of a name or username. Leave out to list." },
      limit: { type: "integer", minimum: 1, maximum: MAX_RESULTS, description: "Default 10." },
    },
    additionalProperties: false,
  },
  kind: "read",
  label: (args) => (str(args.query, 40) ? `Looking up “${str(args.query, 40)}”` : "Listing people"),
  async run(args, ctx) {
    if (ctx.actor.role === "guest") throw new ToolError("Guests can’t use the agent’s tools.");
    const query = str(args.query, 80).replace(/^@/, "").toLowerCase();
    const asked = Number(args.limit);
    const limit = Number.isFinite(asked)
      ? Math.max(1, Math.min(MAX_RESULTS, Math.trunc(asked)))
      : DEFAULT_RESULTS;
    const contains = `%${escapeLike(query)}%`;
    const people = await all<Row>(
      `SELECT u.id, u.username, u.global_name, m.role
       FROM workspace_members m JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = ? AND m.status = 'active' AND u.disabled = 0 AND u.banned_at IS NULL
         ${query ? "AND (lower(u.username) LIKE ? ESCAPE '\\' OR lower(u.global_name) LIKE ? ESCAPE '\\')" : ""}
       ORDER BY ${
         query
           ? `(lower(u.username) = ? OR lower(u.global_name) = ?) DESC,
              (lower(u.username) LIKE ? ESCAPE '\\' OR lower(u.global_name) LIKE ? ESCAPE '\\') DESC,`
           : ""
       } lower(COALESCE(u.global_name, u.username)), u.id
       LIMIT ?`,
      [
        ctx.workspaceId,
        ...(query
          ? [contains, contains, query, query, `${escapeLike(query)}%`, `${escapeLike(query)}%`]
          : []),
        limit,
      ],
    );
    if (!people.length)
      return {
        content: query
          ? `No active member matches “${str(args.query, 80)}”. Try a shorter part of the name.`
          : "There are no active members.",
        detail: "No one found",
      };

    // Teamspaces, for just these people, narrowed to those this run may mention.
    const usable = await usableTeamspaceIds(ctx);
    const byPerson = new Map<string, string[]>();
    if (usable.size) {
      const memberships = await all<{ user_id: string; name: string; id: string }>(
        `SELECT tm.user_id, t.name, t.id FROM teamspace_members tm
         JOIN teamspaces t ON t.id = tm.teamspace_id
         WHERE t.workspace_id = ? AND t.archived = 0
           AND tm.user_id IN (${people.map(() => "?").join(",")})
         ORDER BY t.sort_index, t.name`,
        [ctx.workspaceId, ...people.map((p) => p.id)],
      );
      for (const m of memberships)
        if (usable.has(m.id)) byPerson.set(m.user_id, [...(byPerson.get(m.user_id) ?? []), m.name]);
    }

    const duplicates = new Map<string, number>();
    for (const p of people) {
      const key = (p.global_name || p.username).toLowerCase();
      duplicates.set(key, (duplicates.get(key) ?? 0) + 1);
    }
    const result = people.map((p) => {
      const name = p.global_name || p.username;
      return {
        id: p.id,
        name,
        username: p.username,
        role: p.role,
        // What to write after the @ in a comment so it becomes a mention. Two people sharing a
        // display name are told apart by username.
        mention: `@${(duplicates.get(name.toLowerCase()) ?? 0) > 1 ? p.username : name}`,
        teamspaces: (byPerson.get(p.id) ?? []).slice(0, 12),
      };
    });
    return {
      content: JSON.stringify({ people: result, more: people.length === limit ? true : undefined }),
      detail: `${people.length} ${people.length === 1 ? "person" : "people"}`,
    };
  },
};
