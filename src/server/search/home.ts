import type { SessionUser } from "../auth/session";
import { all } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { filterVisiblePageIds } from "../permissions/resolve";
import { type SearchHit, breadcrumbPaths } from "./index";

/** A page quick find lists before anything is typed, with what its filters need to know. */
export type HomeItem = Omit<SearchHit, "snippet" | "score" | "similar"> & {
  favorite: boolean;
  /** Shared with the viewer by name, and someone else's. */
  shared: boolean;
  visitedAt: string | null;
};

type HomeRow = {
  id: string;
  title: string | null;
  first_line: string | null;
  icon_json: string | null;
  kind: "page" | "database" | "base";
  parent_type: string;
  teamspace_id: string | null;
  last_edited_at: string | null;
  last_edited_by: string | null;
  created_at: string | null;
  created_by: string | null;
  visited_at: string | null;
};

const COLUMNS = `p.id, p.title, p.first_line, p.icon_json, p.kind, p.parent_type, p.teamspace_id, p.last_edited_at,
  p.last_edited_by, p.created_at, p.created_by`;

/**
 * Quick find's starting point: the pages you visited most recently (newest first) and your
 * favourites, each only if you can still open it, with breadcrumbs and the facts the filters
 * check (kind, place, creator, last editor, shared), so filters narrow them without a request.
 */
export async function searchHome(
  user: SessionUser,
  workspaceId: string,
  { recentLimit = 20, favoriteLimit = 20 } = {},
): Promise<{ recent: HomeItem[]; favorites: HomeItem[] }> {
  const [recentRows, favoriteRows] = await Promise.all([
    all<HomeRow>(
      `SELECT ${COLUMNS}, v.visited_at
       FROM page_visits v JOIN pages p ON p.id = v.page_id
       WHERE v.user_id = ? AND p.workspace_id = ? AND p.archived = 0
       ORDER BY v.visited_at DESC LIMIT ?`,
      [user.id, workspaceId, recentLimit],
    ),
    // CROSS JOIN pins the join order (see favoritePages).
    all<HomeRow>(
      `SELECT ${COLUMNS}, NULL AS visited_at
       FROM page_favorites f CROSS JOIN pages p ON p.id = f.page_id
       WHERE f.user_id = ? AND p.workspace_id = ? AND p.archived = 0
       ORDER BY f.sort_index LIMIT ?`,
      [user.id, workspaceId, favoriteLimit],
    ),
  ]);
  const ids = [...new Set([...recentRows, ...favoriteRows].map((r) => r.id))];
  if (!ids.length) return { recent: [], favorites: [] };

  const known = new Map<string, boolean>();
  const visible = await filterVisiblePageIds(user, ids);
  for (const id of ids) known.set(id, visible.has(id));
  const live = ids.filter((id) => visible.has(id));
  const [paths, favoriteIds, sharedIds] = await Promise.all([
    breadcrumbPaths(user, workspaceId, live, known),
    idsWhere(
      "SELECT page_id AS id FROM page_favorites WHERE user_id = ? AND page_id IN",
      user.id,
      live,
    ),
    idsWhere(
      "SELECT DISTINCT page_id AS id FROM page_shares WHERE subject_type = 'user' AND subject_id = ? AND page_id IN",
      user.id,
      live,
    ),
  ]);
  const toItem = (r: HomeRow): HomeItem => ({
    pageId: r.id,
    title: r.title || "Untitled",
    firstLine: r.title?.trim() ? undefined : r.first_line || undefined,
    icon: r.icon_json ? safeJson(r.icon_json) : null,
    teamspaceId: r.teamspace_id,
    kind: r.kind,
    row: r.kind === "page" && r.parent_type === "database",
    path: paths.get(r.id) ?? [],
    lastEditedAt: r.last_edited_at,
    lastEditedBy: r.last_edited_by,
    createdAt: r.created_at,
    createdBy: r.created_by,
    favorite: favoriteIds.has(r.id),
    shared: sharedIds.has(r.id) && r.created_by !== user.id,
    visitedAt: r.visited_at,
  });
  return {
    recent: recentRows.filter((r) => visible.has(r.id)).map(toItem),
    favorites: favoriteRows.filter((r) => visible.has(r.id)).map(toItem),
  };
}

const safeJson = (text: string) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

async function idsWhere(sql: string, userId: string, ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const slice of chunked(ids, 90))
    for (const row of await all<{ id: string }>(`${sql} (${placeholders(slice)})`, [
      userId,
      ...slice,
    ]))
      out.add(row.id);
  return out;
}
