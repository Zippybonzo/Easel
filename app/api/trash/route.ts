import { json, route } from "@/server/api/handler";
import { trashedPages } from "@/server/db/queries/pages";
import { filterVisiblePageIds } from "@/server/permissions";
import { requireWorkspaceContext } from "@/server/tenancy/context";

export const GET = route(async () => {
  const ctx = await requireWorkspaceContext();
  const pages = await trashedPages(ctx.workspace.id);
  const visible = await filterVisiblePageIds(
    ctx.user,
    pages.map((p: any) => p.id),
  );
  return json({ pages: pages.filter((p: any) => visible.has(p.id)) });
});
