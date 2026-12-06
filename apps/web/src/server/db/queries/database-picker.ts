import type { SessionUser } from "../../auth/session";
import { filterVisiblePageIds } from "../../permissions/resolve";
import { breadcrumbPaths } from "../../search";
import { all } from "../client";

export type PickableDatabase = {
  id: string;
  title: string;
  icon: unknown;
  path: { id: string; title: string }[];
  root: string | null;
};

type Row = {
  id: string;
  title: string;
  icon_json: string | null;
  parent_type: string;
  teamspace_name: string | null;
};

const SCAN_LIMIT = 200;
const RESULT_LIMIT = 40;

/** Databases the user can open, most recently visited first, each with its breadcrumb trail. */
export async function pickableDatabases(
  user: SessionUser,
  workspaceId: string,
  query: string,
): Promise<PickableDatabase[]> {
  const term = query.trim();
  const rows = await all<Row>(
    `SELECT p.id, p.title, p.icon_json, p.parent_type, t.name AS teamspace_name,
       (SELECT v.visited_at FROM page_visits v WHERE v.user_id = ? AND v.page_id = p.id) AS visited_at
     FROM pages p LEFT JOIN teamspaces t ON t.id = p.teamspace_id
     WHERE p.workspace_id = ? AND p.kind = 'database' AND p.archived = 0
       ${term ? "AND p.title LIKE ? ESCAPE '\\'" : ""}
     ORDER BY visited_at IS NULL, visited_at DESC, p.last_edited_at DESC
     LIMIT ${SCAN_LIMIT}`,
    [user.id, workspaceId, ...(term ? [`%${term.replace(/[\\%_]/g, (m) => `\\${m}`)}%`] : [])],
  );
  const visible = await filterVisiblePageIds(
    user,
    rows.map((r) => r.id),
  );
  const picked = rows.filter((r) => visible.has(r.id)).slice(0, RESULT_LIMIT);
  const paths = await breadcrumbPaths(
    user,
    workspaceId,
    picked.map((r) => r.id),
    new Map([...visible].map((id) => [id, true])),
  );
  return picked.map((r) => ({
    id: r.id,
    title: r.title || "Untitled",
    icon: r.icon_json ? JSON.parse(r.icon_json) : null,
    path: paths.get(r.id) ?? [],
    root: r.teamspace_name ?? (r.parent_type === "workspace_private" ? "Private" : null),
  }));
}
