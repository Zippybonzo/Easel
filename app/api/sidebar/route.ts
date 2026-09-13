import { json, requireAuthContext, route } from "@/server/api/handler";
import { sidebarTree } from "@/server/db/queries/sidebar";

export const GET = route(async () => {
  const { user } = await requireAuthContext();
  return json(await sidebarTree(user));
});
