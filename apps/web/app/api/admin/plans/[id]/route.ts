import { requestIpHash } from "@/server/admin/ip";
import { json, parseBody, route } from "@/server/api/handler";
import { planUpdateSchema, updatePlan } from "@/server/plans/admin";
import { requirePlatformAdmin } from "@/server/tenancy/platform";

export const PUT = route(async (request, context) => {
  const admin = await requirePlatformAdmin();
  const { id } = await context.params;
  const body = await parseBody(request, planUpdateSchema);
  await updatePlan(admin, id, body, await requestIpHash());
  return json({ ok: true });
});
