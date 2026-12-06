import { nowIso } from "@/lib/time";
import { all, raw } from "../db/client";
import { placeholders } from "../db/in-list";
import { policyOf } from "../workspace-policy";

type WorkspaceLike = { id: string; settingsJson: unknown };

export async function joinDefaultTeamspaces(ws: WorkspaceLike, userIds: string[]): Promise<number> {
  const ids = policyOf(ws.settingsJson as any).defaultTeamspaceIds;
  if (!ids.length || !userIds.length) return 0;
  const teamspaces = await all<{ id: string; default_role: string }>(
    `SELECT id, default_role FROM teamspaces
     WHERE workspace_id = ? AND archived = 0 AND access <> 'private' AND id IN (${placeholders(ids)})`,
    [ws.id, ...ids],
  );
  if (!teamspaces.length) return 0;
  const now = nowIso();
  const d = raw();
  const statements = userIds.flatMap((userId) =>
    teamspaces.map((t) =>
      d
        .prepare(
          `INSERT OR IGNORE INTO teamspace_members (teamspace_id, user_id, role, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(t.id, userId, t.default_role || "editor", now, now),
    ),
  );
  for (let i = 0; i < statements.length; i += 50) await d.batch(statements.slice(i, i + 50));
  return statements.length;
}
