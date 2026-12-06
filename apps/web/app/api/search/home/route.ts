import { json, route } from "@/server/api/handler";
import { searchHome } from "@/server/search/home";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/** What quick find shows before anything is typed: recent pages and favourites. */
export const GET = route(async () => {
  const ctx = await requireWorkspaceContext();
  return json(await searchHome(ctx.user, ctx.workspace.id));
});
