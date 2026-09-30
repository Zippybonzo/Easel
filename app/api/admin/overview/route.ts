import { getOverview } from "@/server/admin/overview";
import { json, route } from "@/server/api/handler";
import { requirePlatformAdmin } from "@/server/tenancy/platform";

export const GET = route(async () => {
  await requirePlatformAdmin();
  return json(await getOverview());
});
