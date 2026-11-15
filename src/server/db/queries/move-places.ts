import { pageTitleText } from "@/lib/page-title";
import type { SessionUser } from "../../auth/session";
import { resolvePagePermissions } from "../../permissions/resolve";
import { resolveTeamspacePermission } from "../../permissions/targets";
import { all } from "../client";
import { placeholders } from "../in-list";
import { jumpBackIn } from "./home";
import { pageAncestors } from "./pages";
import { getTeamspace } from "./teamspaces";

/** A place Move to can offer before anything is typed. `path` is where a page sits. */
export type MovePlace =
  | { kind: "page"; id: string; title: string; icon: unknown; path: string }
  | { kind: "teamspace"; id: string; title: string; icon: unknown };

type PageLite = {
  id: string;
  title: string;
  first_line: string | null;
  icon_json: string | null;
  kind: string;
  parent_type: string;
  parent_id: string | null;
  teamspace_id: string | null;
  workspace_id: string | null;
  archived: number;
};

const CONTEXT_LIMIT = 3;
const FREQUENT_LIMIT = 4;

const parseIcon = (raw: string | null): unknown => {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

/** A teamspace's stored icon ("🎨", "lucide:…", "file:…") as the page icon shape. */
const teamspaceIcon = (icon: string | null): unknown =>
  !icon
    ? null
    : icon.startsWith("lucide:")
      ? {
          type: "lucide",
          name: icon.slice(7).split(":")[0],
          color: icon.split(":")[2] ?? "default",
        }
      : icon.startsWith("file:")
        ? { type: "file", fileId: icon.slice(5) }
        : { type: "emoji", emoji: icon };

async function loadPages(ids: string[], workspaceId: string): Promise<Map<string, PageLite>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const rows = await all<PageLite>(
    `SELECT id, title, first_line, icon_json, kind, parent_type, parent_id, teamspace_id,
            workspace_id, archived
     FROM pages WHERE workspace_id = ? AND id IN (${placeholders(unique)})`,
    [workspaceId, ...unique],
  );
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * What Move to suggests before typing, after this browser's own recent destinations:
 *
 * - `context`: where the person is working. The page open now (when it isn't what is being
 *   moved), its parent, and its teamspace; then, for the page being moved, the page above its
 *   parent and its teamspace (one level out).
 * - `frequent`: the pages they visit most (Home's frecency), as places to file things under.
 *
 * Only pages they can edit and teamspaces they can add to; never a page being moved or one
 * inside it, and never a database row. The client drops the page's current place.
 */
export async function movePlaces(
  user: SessionUser,
  workspaceId: string,
  input: { moving: string[]; here: string | null; now: Date },
): Promise<{ context: MovePlace[]; frequent: MovePlace[] }> {
  const moving = new Set(input.moving);
  const here = input.here && !moving.has(input.here) ? input.here : null;
  const first = input.moving[0] ?? null;
  const known = await loadPages([here ?? "", first ?? ""], workspaceId);
  const herePage = here ? known.get(here) : undefined;
  const movedPage = first ? known.get(first) : undefined;

  // Candidates in order of preference, as [kind, id].
  const wanted: ["page" | "teamspace", string][] = [];
  if (herePage && !herePage.archived) {
    if (herePage.kind === "page" && herePage.parent_type !== "database")
      wanted.push(["page", herePage.id]);
    if (herePage.parent_type === "page" && herePage.parent_id)
      wanted.push(["page", herePage.parent_id]);
    if (herePage.teamspace_id) wanted.push(["teamspace", herePage.teamspace_id]);
  }
  if (movedPage && movedPage.parent_type === "page" && movedPage.parent_id) {
    const parent = (await loadPages([movedPage.parent_id], workspaceId)).get(movedPage.parent_id);
    if (parent?.parent_type === "page" && parent.parent_id) wanted.push(["page", parent.parent_id]);
  }
  if (movedPage?.teamspace_id) wanted.push(["teamspace", movedPage.teamspace_id]);

  const visits = await jumpBackIn(user, workspaceId, input.now, 12).catch(() => []);
  const frequentIds = visits.filter((v) => v.kind === "page").map((v) => v.id);

  const pageIds = [
    ...wanted.filter(([kind]) => kind === "page").map(([, id]) => id),
    ...frequentIds,
  ].filter((id) => !moving.has(id));
  const [pagesById, levels] = await Promise.all([
    loadPages(pageIds, workspaceId),
    resolvePagePermissions(user, pageIds),
  ]);

  const pagePlace = async (id: string): Promise<MovePlace | null> => {
    const page = pagesById.get(id);
    if (
      !page ||
      page.archived ||
      page.kind !== "page" ||
      page.parent_type === "database" ||
      // An agent's page keeps to its agent: it is no place to file things.
      page.parent_type === "agent"
    )
      return null;
    const level = levels.get(id) ?? "none";
    if (level !== "edit" && level !== "full") return null;
    const ancestors = await pageAncestors(id);
    // Moving a page into itself (or anything inside it) is not a move.
    if (ancestors.some((a) => moving.has(a.id))) return null;
    return {
      kind: "page",
      id,
      title: pageTitleText(page.title, page.first_line ?? undefined),
      icon: parseIcon(page.icon_json),
      path: ancestors.map((a) => pageTitleText(a.title, a.firstLine, 40)).join(" / "),
    };
  };

  const teamspacePlace = async (id: string): Promise<MovePlace | null> => {
    const level = await resolveTeamspacePermission(user, id);
    if (level !== "edit" && level !== "full") return null;
    const teamspace = await getTeamspace(id);
    if (!teamspace || teamspace.archived || teamspace.workspaceId !== workspaceId) return null;
    return { kind: "teamspace", id, title: teamspace.name, icon: teamspaceIcon(teamspace.icon) };
  };

  const seen = new Set<string>();
  const take = async (
    list: ["page" | "teamspace", string][],
    limit: number,
  ): Promise<MovePlace[]> => {
    const out: MovePlace[] = [];
    for (const [kind, id] of list) {
      if (out.length >= limit) break;
      const key = `${kind}:${id}`;
      if (seen.has(key) || (kind === "page" && moving.has(id))) continue;
      seen.add(key);
      const place = kind === "page" ? await pagePlace(id) : await teamspacePlace(id);
      if (place) out.push(place);
    }
    return out;
  };

  const context = await take(wanted, CONTEXT_LIMIT);
  const frequent = await take(
    frequentIds.map((id) => ["page", id] as ["page", string]),
    FREQUENT_LIMIT,
  );
  return { context, frequent };
}
