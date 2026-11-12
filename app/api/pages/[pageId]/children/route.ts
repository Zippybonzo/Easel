import { json, requireAuthContext, route } from "@/server/api/handler";
import { onlyVisible, pageChildren } from "@/server/db/queries/pages";
import { childNodes } from "@/server/db/queries/sidebar";
import { requirePermission } from "@/server/permissions";

export const GET = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  if (new URL(request.url).searchParams.get("tree") === "1") {
    const nodes = await childNodes(pageId);
    const pages = await onlyVisible(
      user,
      nodes.filter((n) => n.parentType !== "view"),
    );
    const visible = new Set(pages.map((n) => n.id));
    return json(nodes.filter((n) => n.parentType === "view" || visible.has(n.id)));
  }
  return json({ children: await onlyVisible(user, await pageChildren(pageId)) });
});
