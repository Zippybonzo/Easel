import { json, route } from "@/server/api/handler";
import { all, first } from "@/server/db/client";
import { onlyVisible } from "@/server/db/queries/pages";
import { requirePageContext } from "@/server/wiki/context";
import { isWiki } from "@/server/wiki/wiki";

/** Most pages listed on a wiki's home; the table view has the rest. */
const MAX_PAGES = 200;

/**
 * The pages in a wiki, for the column beside its home page: each one's title, icon and whether
 * it is verified, in the wiki's own order, plus the view that shows them all as a table.
 */
export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user, workspaceId } = await requirePageContext(pageId, "view");
  if (!(await isWiki(pageId, workspaceId)))
    return json({ pages: [], more: false, tableViewId: null });

  const rows = await all<{
    id: string;
    title: string;
    first_line: string;
    icon_json: string | null;
    kind: string;
    verified_at: string | null;
    verification_expires_at: string | null;
  }>(
    `SELECT id, title, first_line, icon_json, kind, verified_at, verification_expires_at FROM pages
     WHERE workspace_id = ? AND database_id = ? AND parent_type = 'database' AND archived = 0
       AND (properties_cache_json IS NULL OR json_extract(properties_cache_json, '$.__is_template') IS NOT 1)
     ORDER BY sort_index, id LIMIT ?`,
    [workspaceId, pageId, MAX_PAGES + 1],
  );
  const visible = await onlyVisible(user, rows.slice(0, MAX_PAGES));
  const view = await first<{ id: string }>(
    "SELECT id FROM views WHERE database_id = ? ORDER BY is_default DESC, sort_index LIMIT 1",
    [pageId],
  );
  const now = Date.now();
  return json({
    pages: visible.map((r) => ({
      id: r.id,
      title: r.title,
      ...(r.title.trim() ? {} : { firstLine: r.first_line }),
      icon: r.icon_json ? safeParse(r.icon_json) : null,
      kind: r.kind,
      verified:
        !!r.verified_at &&
        (!r.verification_expires_at || Date.parse(r.verification_expires_at) > now),
    })),
    more: rows.length > MAX_PAGES,
    tableViewId: view?.id ?? null,
  });
});

function safeParse(raw: string) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
