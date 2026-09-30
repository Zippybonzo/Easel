import { json, route } from "@/server/api/handler";
import { fetchPages } from "@/server/db/queries/lookup";
import { requireWorkspaceContext } from "@/server/tenancy/context";

export const GET = route(async (request) => {
  const { user, workspace } = await requireWorkspaceContext();
  const ids = (new URL(request.url).searchParams.get("ids") ?? "")
    .split(",")
    .filter(Boolean)
    .slice(0, 200);
  const map = await fetchPages(ids, user, workspace.id);
  return json({ pages: [...map.values()] });
});
