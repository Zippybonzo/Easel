import { json, requireAuthContext, route } from "@/server/api/handler";
import { pageChildren } from "@/server/db/queries/pages";
import { childNodes } from "@/server/db/queries/sidebar";
import { requirePermission } from "@/server/permissions";

export const GET = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  if (new URL(request.url).searchParams.get("tree") === "1") return json(await childNodes(pageId));
  return json({ children: await pageChildren(pageId) });
});
