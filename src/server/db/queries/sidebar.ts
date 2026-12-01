import { type OnboardingPrefs, onboardingForWorkspace } from "@/lib/onboarding";
import { MAX_RECENTS, type SidebarPrefs } from "@/lib/sidebar-prefs";
import type { TeamspaceColor, TeamspaceSettings, TeamspaceSort } from "@/lib/teamspace-settings";
import { filterVisiblePageIds, visibleTeamspaceIds } from "../../permissions/resolve";
import { canManageTeamspace } from "../../permissions/teamspace-rules";
import type { WorkspaceContext } from "../../tenancy/context";
import { all } from "../client";
import { favoritePages, recentPages } from "./pages";
import { sidebarPrefsFor } from "./sidebar-prefs";
import { listTeamspaces, teamspaceMembership } from "./teamspaces";
import { readUserPrefs } from "./user-prefs";

export type SidebarNode = {
  id: string;
  /** As typed: empty for an untitled page (show it with `<PageTitle>`, never as is). */
  title: string;
  /** The body's first line, which names an untitled page (muted). */
  firstLine?: string;
  icon: any;
  kind: "page" | "database" | "base";
  hasChildren: boolean;
  parentId: string | null;
  parentType: string;
  sortIndex: number;
  view?: { layout: string; icon: string | null };
};

export type SidebarTeamspace = {
  id: string;
  name: string;
  icon: string | null;
  access: string;
  color: TeamspaceColor | null;
  memberCount: number;
  role: string | null;
  canManage: boolean;
  landingPageId: string | null;
  sort: TeamspaceSort;
  pages: SidebarNode[];
};

export type SidebarTree = {
  favorites: SidebarNode[];
  teamspaces: SidebarTeamspace[];
  private: SidebarNode[];
  shared: SidebarNode[];
  recents: SidebarNode[];
  prefs?: SidebarPrefs;
  /** Rides along like `prefs`, so the getting-started card paints right the first time. */
  onboarding?: OnboardingPrefs;
};

/**
 * An agent's own page (its personality and memory) is opened from its agent, never from the
 * sidebar, so it is left out of Favourites and Recents (and of Shared, in SQL). The place column
 * is dropped again so these lists keep reading as they always have.
 */
const withoutAgentPages = (rows: any[]): any[] =>
  rows.filter((r) => r.parent_type !== "agent").map(({ parent_type: _place, ...rest }) => rest);

const toNode = (r: any): SidebarNode => ({
  id: r.id,
  title: r.title ?? "",
  ...(r.first_line && !r.title ? { firstLine: r.first_line } : {}),
  icon: r.icon_json ? JSON.parse(r.icon_json) : null,
  kind: r.kind,
  hasChildren: !!r.has_children,
  parentId: r.parent_id ?? null,
  parentType: r.parent_type ?? "teamspace",
  sortIndex: r.sort_index ?? 0,
});

const RECENT_LIMIT = MAX_RECENTS;

const PINNED_VIEWS_SQL = `SELECT v.id, v.name, v.icon, v.layout, v.sort_index FROM views v
  WHERE (v.container_id = ? OR (v.database_id = ? AND v.container_id IS NULL))
    AND v.owner_block_id IS NULL AND json_extract(v.options_json, '$.sidebar') = 1
  ORDER BY v.sort_index`;

const hasPinnedViews = (alias: string) =>
  `(${alias}.kind = 'database' AND EXISTS (SELECT 1 FROM views v WHERE (v.container_id = ${alias}.id OR (v.database_id = ${alias}.id AND v.container_id IS NULL)) AND v.owner_block_id IS NULL AND json_extract(v.options_json, '$.sidebar') = 1))`;

const ORDER_BY: Record<TeamspaceSort, string> = {
  manual: "p.sort_index",
  alphabetical: "p.title COLLATE NOCASE, p.sort_index",
  edited: "COALESCE(p.last_edited_at, p.updated_at) DESC",
};

const topLevelSql = (sort: TeamspaceSort) => `
  SELECT p.id, p.title, p.first_line, p.icon_json, p.kind, p.parent_id, p.parent_type, p.sort_index,
    (EXISTS (SELECT 1 FROM pages c WHERE c.parent_id = p.id AND c.parent_type IN ('page','database') AND c.archived = 0) OR ${hasPinnedViews("p")}) AS has_children
  FROM pages p
  WHERE p.archived = 0 AND p.parent_type = ? AND p.parent_id IS ?
  ORDER BY ${ORDER_BY[sort]}`;

/** Pinned pages lead, in pin order; nested pages are hidden when the teamspace turns them off. */
export function arrangeTeamspacePages(nodes: SidebarNode[], settings: TeamspaceSettings) {
  const pins = new Map(settings.pinnedPageIds.map((id, i) => [id, i]));
  const pinned = nodes
    .filter((n) => pins.has(n.id))
    .sort((a, b) => pins.get(a.id)! - pins.get(b.id)!);
  const rest = nodes.filter((n) => !pins.has(n.id));
  const ordered = pinned.length ? [...pinned, ...rest] : nodes;
  return settings.showNested ? ordered : ordered.map((n) => ({ ...n, hasChildren: false }));
}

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
    const shown = spaces.filter((ts) => allowed.has(ts.id));
    const membership = await teamspaceMembership(
      user.id,
      shown.map((ts) => ts.id),
    );
    return Promise.all(
      shown.map(async (ts): Promise<SidebarTeamspace> => {
        const nodes = arrangeTeamspacePages(
          (await all<any>(topLevelSql(ts.settings.sort), ["teamspace", ts.id])).map(toNode),
          ts.settings,
        );
        const mine = membership.get(ts.id);
        return {
          id: ts.id,
          name: ts.name,
          icon: ts.icon,
          access: ts.access,
          color: ts.settings.color,
          memberCount: mine?.count ?? 0,
          role: mine?.role ?? null,
          canManage: canManageTeamspace({
            workspaceRole: ctx.role,
            membershipRole: mine?.role ?? null,
          }),
          landingPageId: ts.settings.landingPageId,
          sort: ts.settings.sort,
          pages: ctx.role === "guest" ? await visibleNodes(nodes) : nodes,
        };
      }),
    );
  };

  const [teamspaceNodes, privatePages, shared, favorites, recents, stored] = await Promise.all([
    teamspaceTree(),
    all<any>(
      `SELECT p.id, p.title, p.first_line, p.icon_json, p.kind, p.parent_id, p.parent_type, p.sort_index,
        (EXISTS (SELECT 1 FROM pages c WHERE c.parent_id = p.id AND c.archived = 0) OR ${hasPinnedViews("p")}) AS has_children
       FROM pages p WHERE p.workspace_id = ? AND p.archived = 0 AND p.parent_type = 'workspace_private' AND p.created_by = ?
         -- The Mail database lives in Private but is opened through Mail (/mail), not the sidebar.
         AND p.id NOT IN (SELECT database_id FROM mail_users WHERE user_id = ? AND database_id IS NOT NULL)
       ORDER BY p.sort_index`,
      [ctx.workspace.id, user.id, user.id],
    ).then((rows) => rows.map(toNode)),
    all<any>(
      `SELECT p.id, p.title, p.first_line, p.icon_json, p.kind, p.parent_id, p.parent_type, p.sort_index,
        (EXISTS (SELECT 1 FROM pages c WHERE c.parent_id = p.id AND c.archived = 0) OR ${hasPinnedViews("p")}) AS has_children
       FROM pages p JOIN page_shares s ON s.page_id = p.id
       WHERE p.workspace_id = ? AND p.archived = 0 AND p.parent_type <> 'agent' AND s.subject_type = 'user' AND s.subject_id = ? AND s.inherited = 0
       ORDER BY p.sort_index`,
      [ctx.workspace.id, user.id],
    ).then((rows) => rows.map(toNode)),
    favoritePages(user.id, ctx.workspace.id).then((rows) =>
      visibleNodes(withoutAgentPages(rows).map(toNode)),
    ),
    recentPages(user.id, RECENT_LIMIT, ctx.workspace.id).then((rows) =>
      visibleNodes(withoutAgentPages(rows).map(toNode)),
    ),
    readUserPrefs(user.id).catch(() => null),
  ]);
  const tree: SidebarTree = {
    favorites,
    teamspaces: teamspaceNodes,
    private: privatePages,
    shared,
    recents,
    prefs: stored ? sidebarPrefsFor(stored, ctx.workspace.id) : undefined,
    onboarding: stored ? onboardingForWorkspace(stored.onboarding, ctx.workspace.id) : undefined,
  };
  return tree;
}

export async function childNodes(parentId: string): Promise<SidebarNode[]> {
  const [pinned, rows] = await Promise.all([
    pinnedViewNodes(parentId),
    all<any>(
      `SELECT p.id, p.title, p.first_line, p.icon_json, p.kind, p.parent_id, p.parent_type, p.sort_index,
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

export async function teamspaceTopLevel(
  teamspaceId: string,
  settings: TeamspaceSettings,
): Promise<SidebarNode[]> {
  return arrangeTeamspacePages(
    (await all<any>(topLevelSql(settings.sort), ["teamspace", teamspaceId])).map(toNode),
    settings,
  );
}

export type TeamspaceEdit = SidebarNode & { editedAt: string; editorName: string | null };

export async function teamspaceRecentEdits(
  teamspaceId: string,
  limit = 8,
): Promise<TeamspaceEdit[]> {
  const rows = await all<any>(
    `SELECT p.id, p.title, p.first_line, p.icon_json, p.kind, p.parent_id, p.parent_type, p.sort_index, 0 AS has_children,
       COALESCE(p.last_edited_at, p.updated_at) AS edited_at,
       COALESCE(u.global_name, u.username) AS editor_name
     FROM pages p LEFT JOIN users u ON u.id = p.last_edited_by
     WHERE p.teamspace_id = ? AND p.archived = 0 AND p.parent_type != 'database'
     ORDER BY edited_at DESC LIMIT ?`,
    [teamspaceId, limit],
  );
  return rows.map((r) => ({ ...toNode(r), editedAt: r.edited_at, editorName: r.editor_name }));
}
