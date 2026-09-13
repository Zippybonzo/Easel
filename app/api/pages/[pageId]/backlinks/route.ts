import { json, requireAuthContext, route } from "@/server/api/handler";
import { backlinks } from "@/server/db/queries/pages";
import { filterVisiblePageIds, requirePermission } from "@/server/permissions";

export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  const links = await backlinks(pageId);
  const visible = await filterVisiblePageIds(
    user,
    links.map((l: any) => l.id),
  );
  return json({ backlinks: links.filter((l: any) => visible.has(l.id)) });
});
