import { badRequest } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { all, first } from "@/server/db/client";
import { unpublishPage } from "@/server/db/queries/shares";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";

type Row = {
  page_id: string;
  slug: string;
  allow_search_engines: number;
  allow_duplicate: number;
  published_at: string;
  published_by: string | null;
  title: string | null;
  icon_json: string | null;
  kind: string | null;
  archived: number | null;
  username: string | null;
  global_name: string | null;
  avatar_url: string | null;
  views: number | null;
};

export const GET = route(async () => {
  const ctx = await requireWorkspaceAdmin();
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const rows = await all<Row>(
    `SELECT pp.page_id, pp.slug, pp.allow_search_engines, pp.allow_duplicate, pp.published_at, pp.published_by,
            p.title, p.icon_json, p.kind, p.archived,
            u.username, u.global_name, u.avatar_url,
            (SELECT SUM(v.views) FROM page_view_daily v WHERE v.page_id = pp.page_id AND v.day >= ?) AS views
     FROM published_pages pp
     JOIN pages p ON p.id = pp.page_id AND p.workspace_id = pp.workspace_id
     LEFT JOIN users u ON u.id = pp.published_by
     WHERE pp.workspace_id = ?
     ORDER BY pp.published_at DESC
     LIMIT 500`,
    [since, ctx.workspace.id],
  );
  return json({
    pages: rows.map((r) => ({
      pageId: r.page_id,
      title: r.title || "Untitled",
      icon: r.icon_json ? JSON.parse(r.icon_json) : null,
      kind: r.kind ?? "page",
      archived: !!r.archived,
      path: `/p/${ctx.workspace.slug}/${r.slug}`,
      allowSearchEngines: !!r.allow_search_engines,
      allowDuplicate: !!r.allow_duplicate,
      publishedAt: r.published_at,
      publishedBy: r.username
        ? {
            id: r.published_by,
            name: r.global_name || r.username,
            avatarUrl: r.avatar_url,
          }
        : null,
      views30d: r.views ?? 0,
    })),
    analytics: ctx.workspace.settingsJson.pageAnalyticsEnabled !== false,
  });
});

export const DELETE = route(async (request) => {
  const ctx = await requireWorkspaceAdmin();
  const pageId = new URL(request.url).searchParams.get("pageId");
  if (!pageId) throw badRequest("pageId is required");
  const found = await first(
    "SELECT 1 AS ok FROM published_pages WHERE page_id = ? AND workspace_id = ?",
    [pageId, ctx.workspace.id],
  );
  if (found) await unpublishPage(pageId, ctx.user.id);
  return json({ ok: true });
});
