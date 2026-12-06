import { json, requireAuthContext, route } from "@/server/api/handler";
import { all, first } from "@/server/db/client";
import { onlyVisible } from "@/server/db/queries/pages";
import { requirePermission } from "@/server/permissions";

const MAX_SUBPAGES = 100;

type Person = { id: string; name: string; avatarUrl: string | null } | null;

/** Data for the optional page modules: who made and last edited the page, and its sub-pages. */
export const GET = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  const want = new URL(request.url).searchParams;

  const byline = want.get("byline") === "1" ? await loadByline(pageId) : undefined;
  const subpages = want.get("subpages") === "1" ? await loadSubpages(user, pageId) : undefined;
  return json({ byline, subpages });
});

async function loadByline(pageId: string) {
  const row = await first<{
    created_at: string | null;
    last_edited_at: string | null;
    created_by: string | null;
    created_name: string | null;
    created_avatar: string | null;
    edited_by: string | null;
    edited_name: string | null;
    edited_avatar: string | null;
  }>(
    `SELECT p.created_at, p.last_edited_at,
       c.id AS created_by, COALESCE(c.global_name, c.username) AS created_name, c.avatar_url AS created_avatar,
       e.id AS edited_by, COALESCE(e.global_name, e.username) AS edited_name, e.avatar_url AS edited_avatar
     FROM pages p
     LEFT JOIN users c ON c.id = p.created_by
     LEFT JOIN users e ON e.id = p.last_edited_by
     WHERE p.id = ?`,
    [pageId],
  );
  if (!row) return null;
  const person = (id: string | null, name: string | null, avatarUrl: string | null): Person =>
    id ? { id, name: name || "Unknown", avatarUrl } : null;
  return {
    createdAt: row.created_at,
    lastEditedAt: row.last_edited_at,
    createdBy: person(row.created_by, row.created_name, row.created_avatar),
    lastEditedBy: person(row.edited_by, row.edited_name, row.edited_avatar),
  };
}

async function loadSubpages(user: Parameters<typeof onlyVisible>[0], pageId: string) {
  const rows = await all<{
    id: string;
    title: string;
    first_line: string;
    icon_json: string | null;
    kind: string;
  }>(
    `SELECT id, title, first_line, icon_json, kind FROM pages
     WHERE parent_id = ? AND parent_type = 'page' AND archived = 0
       AND (properties_cache_json IS NULL OR json_extract(properties_cache_json, '$.__is_template') IS NOT 1)
     ORDER BY sort_index LIMIT ?`,
    [pageId, MAX_SUBPAGES],
  );
  const visible = await onlyVisible(user, rows);
  return visible.map((r) => ({
    id: r.id,
    title: r.title,
    ...(r.title.trim() ? {} : { firstLine: r.first_line }),
    icon: r.icon_json ? safeParse(r.icon_json) : null,
    kind: r.kind,
  }));
}

function safeParse(raw: string) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
