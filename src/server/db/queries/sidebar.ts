import { filterVisiblePageIds, visibleTeamspaceIds } from "../../permissions/resolve";
import type { WorkspaceContext } from "../../tenancy/context";
import { all } from "../client";
import { favoritePages, recentPages } from "./pages";
import { listTeamspaces } from "./teamspaces";

export type SidebarNode = {
  id: string;
  title: string;
  icon: any;
  kind: "page" | "database";
  hasChildren: boolean;
  parentId: string | null;
  parentType: string;
  sortIndex: number;
  view?: { layout: string; icon: string | null };
};

export type SidebarTree = {
  favorites: SidebarNode[];
  teamspaces: {
    id: string;
    name: string;
    icon: string | null;
    access: string;
    pages: SidebarNode[];
  }[];
  private: SidebarNode[];
  shared: SidebarNode[];
  recents: SidebarNode[];
};

const toNode = (r: any): SidebarNode => ({
  id: r.id,
  title: r.title || "Untitled",
  icon: r.icon_json ? JSON.parse(r.icon_json) : null,
  kind: r.kind,
  hasChildren: !!r.has_children,
  parentId: r.parent_id ?? null,
  parentType: r.parent_type ?? "teamspace",
  sortIndex: r.sort_index ?? 0,
});

const RECENT_LIMIT = 5;

const PINNED_VIEWS_SQL = `SELECT v.id, v.name, v.icon, v.layout, v.sort_index FROM views v
  WHERE (v.container_id = ? OR (v.database_id = ? AND v.container_id IS NULL))
    AND v.owner_block_id IS NULL AND json_extract(v.options_json, '$.sidebar') = 1
  ORDER BY v.sort_index`;

const hasPinnedViews = (alias: string) =>
  `(${alias}.kind = 'database' AND EXISTS (SELECT 1 FROM views v WHERE (v.container_id = ${alias}.id OR (v.database_id = ${alias}.id AND v.container_id IS NULL)) AND v.owner_block_id IS NULL AND json_extract(v.options_json, '$.sidebar') = 1))`;

const TOP_LEVEL_SQL = `
  SELECT p.id, p.title, p.icon_json, p.kind, p.parent_id, p.parent_type, p.sort_index,
    (EXISTS (SELECT 1 FROM pages c WHERE c.parent_id = p.id AND c.parent_type IN ('page','database') AND c.archived = 0) OR ${hasPinnedViews("p")}) AS has_children
  FROM pages p
  WHERE p.archived = 0 AND p.parent_type = ? AND p.parent_id IS ?
  ORDER BY p.sort_index`;

/**
 * Built straight from D1 on every call.
 *
 * This used to be cached in KV behind a global version counter: two KV reads per
 * sidebar load and a KV read plus write on each of the dozen mutations that call
 * `invalidateSidebar`, which made ordinary page edits some of the heaviest KV write
 * traffic in the app. The tree is a handful of indexed D1 lookups, and reading it
 * live also removes the stale-sidebar window the version counter used to leave.
 */
export async function sidebarTree(ctx: WorkspaceContext): Promise<SidebarTree> {
  const { user } = ctx;
  const visibleNodes = async (nodes: SidebarNode[]) => {
    const visible = await filterVisiblePageIds(
      user,
      nodes.map((n) => n.id),
    );
    return nodes.filter((n) => visible.has(n.id));
  };
  const teamspaceTree = async () => {
    const [teamspaceIds, spaces] = await Promise.all([
      visibleTeamspaceIds(ctx),
      listTeamspaces(ctx.workspace.id),
    ]);
    const allowed = new Set(teamspaceIds);
    return Promise.all(
      spaces
        .filter((ts) => allowed.has(ts.id))
        .map(async (ts) => {
          const nodes = (await all<any>(TOP_LEVEL_SQL, ["teamspace", ts.id])).map(toNode);
          return {
            id: ts.id,
            name: ts.name,
            icon: ts.icon,
            access: ts.access,
            pages: ctx.role === "guest" ? await visibleNodes(nodes) : nodes,
          };
        }),
    );
  };

  const [teamspaceNodes, privatePages, shared, favorites, recents] = await Promise.all([
    teamspaceTree(),
    all<any>(
      `SELECT p.id, p.title, p.icon_json, p.kind, p.parent_id, p.parent_type, p.sort_index,
        (EXISTS (SELECT 1 FROM pages c WHERE c.parent_id = p.id AND c.archived = 0) OR ${hasPinnedViews("p")}) AS has_children
       FROM pages p WHERE p.workspace_id = ? AND p.archived = 0 AND p.parent_type = 'workspace_private' AND p.created_by = ?
       ORDER BY p.sort_index`,
      [ctx.workspace.id, user.id],
    ).then((rows) => rows.map(toNode)),
    all<any>(
      `SELECT p.id, p.title, p.icon_json, p.kind, p.parent_id, p.parent_type, p.sort_index,
        (EXISTS (SELECT 1 FROM pages c WHERE c.parent_id = p.id AND c.archived = 0) OR ${hasPinnedViews("p")}) AS has_children
       FROM pages p JOIN page_shares s ON s.page_id = p.id
       WHERE p.workspace_id = ? AND p.archived = 0 AND s.subject_type = 'user' AND s.subject_id = ? AND s.inherited = 0
       ORDER BY p.sort_index`,
      [ctx.workspace.id, user.id],
    ).then((rows) => rows.map(toNode)),
    favoritePages(user.id, ctx.workspace.id).then((rows) => visibleNodes(rows.map(toNode))),
    recentPages(user.id, RECENT_LIMIT, ctx.workspace.id).then((rows) =>
      visibleNodes(rows.map(toNode)),
    ),
  ]);
  const tree: SidebarTree = {
    favorites,
    teamspaces: teamspaceNodes,
    private: privatePages,
    shared,
    recents,
  };
  return tree;
}

export async function childNodes(parentId: string): Promise<SidebarNode[]> {
  const [pinned, rows] = await Promise.all([
    pinnedViewNodes(parentId),
    all<any>(
      `SELECT p.id, p.title, p.icon_json, p.kind, p.parent_id, p.parent_type, p.sort_index,
        (EXISTS (SELECT 1 FROM pages c WHERE c.parent_id = p.id AND c.archived = 0) OR ${hasPinnedViews("p")}) AS has_children
       FROM pages p WHERE p.parent_id = ? AND p.parent_type IN ('page','database') AND p.archived = 0
       ORDER BY p.sort_index`,
      [parentId],
    ),
  ]);
  return [...pinned, ...rows.map(toNode)];
}

export async function pinnedViewNodes(databaseId: string): Promise<SidebarNode[]> {
  const rows = await all<{
    id: string;
    name: string;
    icon: string | null;
    layout: string;
    sort_index: number;
  }>(PINNED_VIEWS_SQL, [databaseId, databaseId]);
  return rows.map((r) => ({
    id: r.id,
    title: r.name || "Untitled",
    icon: null,
    kind: "database",
    hasChildren: false,
    parentId: databaseId,
    parentType: "view",
    sortIndex: r.sort_index,
    view: { layout: r.layout, icon: r.icon },
  }));
}

/**
 * Kept so the mutation routes keep reading declaratively; the tree is no longer
 * cached server-side, so there is nothing to invalidate.
 */
export async function invalidateSidebar(): Promise<void> {}
