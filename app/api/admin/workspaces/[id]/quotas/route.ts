import { requestIpHash } from "@/server/admin/ip";
import { quotaSchema, updateQuotas } from "@/server/admin/workspaces";
import { json, parseBody, route } from "@/server/api/handler";
import { requirePlatformAdmin } from "@/server/tenancy/platform";

export const PUT = route(async (request, context) => {
  const admin = await requirePlatformAdmin();
  const { id } = await context.params;
  const quotas = await parseBody(request, quotaSchema);
  await updateQuotas(admin, id, quotas, await requestIpHash());
  return json({ ok: true });
});
