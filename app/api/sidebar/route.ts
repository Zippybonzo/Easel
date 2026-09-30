import { json, route } from "@/server/api/handler";
import { sidebarTree } from "@/server/db/queries/sidebar";
import { requireWorkspaceContext } from "@/server/tenancy/context";

export const GET = route(async () => {
  return json(await sidebarTree(await requireWorkspaceContext()));
});
