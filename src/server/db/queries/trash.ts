import type { SessionUser } from "../../auth/session";
import { filterVisiblePageIds } from "../../permissions/resolve";
import { breadcrumbPaths } from "../../search";
import { all } from "../client";
import { placeholders } from "../in-list";

export type TrashedPage = {
  id: string;
  title: string | null;
  first_line: string | null;
  icon_json: string | null;
  kind: "page" | "database" | "base";
  archived_at: string | null;
  archived_by: string | null;
  teamspace_id: string | null;
  parent_id: string | null;
  parent_type: string | null;
  created_by: string | null;
  /** Who deleted it: "You" for the viewer, else their name; null when unknown. */
  archived_by_name: string | null;
  /** The teamspace's name, when the viewer can see that teamspace. */
  teamspace_name: string | null;
  /** Where it was: "General / Projects / Q4", or null when that isn't the viewer's to see. */
  location: string | null;
};

const SCAN_LIMIT = 2000;

/**
 * Trash as this person sees it: the top of each deleted subtree they can open, newest first,
 * with where it used to be. Other people's private pages are read past rather than filling the
 * list's quota, so Trash never looks emptier than it is.
 */
export async function visibleTrash(
  user: SessionUser,
  workspaceId: string,
  visibleTeamspaces: string[],
  limit = 200,
): Promise<TrashedPage[]> {
  const out: TrashedPage[] = [];
  let offset = 0;
  let batch = limit;
  while (out.length < limit && offset < SCAN_LIMIT) {
    const rows = await all<TrashedPage>(
      `SELECT p.id, p.title, p.first_line, p.icon_json, p.kind, p.archived_at, p.archived_by, p.teamspace_id,
              p.parent_id, p.parent_type, p.created_by, NULL AS location, NULL AS teamspace_name,
              CASE WHEN p.archived_by = ? THEN 'You' ELSE COALESCE(u.global_name, u.username) END AS archived_by_name
       FROM pages p LEFT JOIN users u ON u.id = p.archived_by WHERE p.workspace_id = ? AND p.archived = 1 AND p.deleted_permanently_at IS NULL AND p.parent_type <> 'agent'
       AND (p.parent_id IS NULL OR NOT EXISTS (SELECT 1 FROM pages pp WHERE pp.id = p.parent_id AND pp.archived = 1))
       ORDER BY p.archived_at DESC, p.id LIMIT ? OFFSET ?`,
      [user.id, workspaceId, batch, offset],
    );
    const visible = await filterVisiblePageIds(
      user,
      rows.map((r) => r.id),
    );
    out.push(...rows.filter((r) => visible.has(r.id)));
    if (rows.length < batch) break;
    offset += batch;
    batch = Math.min(batch * 2, SCAN_LIMIT - offset);
  }
  const pages = out.slice(0, limit);
  if (!pages.length) return pages;

  const teamspaceIds = [
    ...new Set(pages.map((p) => p.teamspace_id).filter((id): id is string => !!id)),
  ].filter((id) => visibleTeamspaces.includes(id));
  const [paths, teamspaces] = await Promise.all([
    breadcrumbPaths(
      user,
      workspaceId,
      pages.map((p) => p.id),
    ),
    teamspaceIds.length
      ? all<{ id: string; name: string }>(
          `SELECT id, name FROM teamspaces WHERE workspace_id = ? AND id IN (${placeholders(teamspaceIds)})`,
          [workspaceId, ...teamspaceIds],
        )
      : [],
  ]);
  const names = new Map(teamspaces.map((t) => [t.id, t.name]));
  return pages.map((page) => {
    const trail = (paths.get(page.id) ?? []).map((p) => p.title || "Untitled");
    const short = trail.length > 2 ? [trail[0]!, "…", trail.at(-1)!] : trail;
    const root = page.teamspace_id
      ? names.get(page.teamspace_id)
      : page.parent_type === "workspace_private" && page.created_by === user.id
        ? "Private"
        : undefined;
    // A page whose parent the viewer can't open says nothing about where it was.
    const hiddenParent =
      (page.parent_type === "page" || page.parent_type === "database") && !trail.length;
    const parts = hiddenParent ? [] : [...(root ? [root] : []), ...short];
    return {
      ...page,
      teamspace_name: page.teamspace_id ? (names.get(page.teamspace_id) ?? null) : null,
      location: parts.length ? parts.join(" / ") : null,
    };
  });
}
