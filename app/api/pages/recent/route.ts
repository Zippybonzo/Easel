import { json, requireAuthContext, route } from "@/server/api/handler";
import { recentPages } from "@/server/db/queries/pages";

export const GET = route(async () => {
  const { user } = await requireAuthContext();
  return json(await recentPages(user.id, 20));
});
