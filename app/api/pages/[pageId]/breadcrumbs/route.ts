import { json, requireAuthContext, route } from "@/server/api/handler";
import { onlyVisible, pageAncestors } from "@/server/db/queries/pages";
import { requirePermission } from "@/server/permissions";

export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  const ancestors = await onlyVisible(user, await pageAncestors(pageId));
  return json({
    ancestors: ancestors.map((p) => ({
      id: p.id,
      title: p.title,
      firstLine: p.firstLine,
      icon: p.iconJson,
      kind: p.kind,
    })),
  });
});
