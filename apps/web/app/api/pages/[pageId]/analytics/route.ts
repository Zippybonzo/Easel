import { forbidden, notFound } from "@/lib/errors";
import { loadPageAnalytics, parseRange } from "@/server/analytics";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { first } from "@/server/db/client";
import { requirePermission } from "@/server/permissions";
import { requireFeature } from "@/server/plans";
import { getMembership, getWorkspaceById } from "@/server/tenancy/workspaces";

export const GET = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  const page = await first<{ workspace_id: string }>(
    "SELECT workspace_id FROM pages WHERE id = ?",
    [pageId],
  );
  if (!page) throw notFound();
  const [membership, workspace] = await Promise.all([
    getMembership(page.workspace_id, user.id),
    getWorkspaceById(page.workspace_id),
  ]);
  if (!membership || membership.status !== "active" || membership.role === "guest")
    throw forbidden("Page analytics is not available to guests");
  if (workspace?.settingsJson.pageAnalyticsEnabled === false) return json({ enabled: false });
  await requireFeature(page.workspace_id, "page_analytics");
  const range = parseRange(new URL(request.url).searchParams.get("range"));
  const analytics = await loadPageAnalytics(pageId, page.workspace_id, range);
  if (!analytics) throw notFound();
  return json(analytics, { headers: { "cache-control": "private, max-age=30" } });
});
