import { getOverview } from "@/server/admin/overview";
import { json, route } from "@/server/api/handler";
import { requireAdmin } from "@/server/tenancy/platform";

export const GET = route(async () => {
  await requireAdmin("overview.read");
  return json(await getOverview());
});
