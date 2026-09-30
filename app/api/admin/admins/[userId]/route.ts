import { revokeAdmin } from "@/server/admin/admins";
import { requestIpHash } from "@/server/admin/ip";
import { json, route } from "@/server/api/handler";
import { requirePlatformAdmin } from "@/server/tenancy/platform";

export const DELETE = route(async (_request, context) => {
  const admin = await requirePlatformAdmin();
  const { userId } = await context.params;
  await revokeAdmin(admin, userId, await requestIpHash());
  return json({ ok: true });
});
