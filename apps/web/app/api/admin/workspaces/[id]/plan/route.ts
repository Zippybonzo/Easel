import { requestIpHash } from "@/server/admin/ip";
import { reasonSchema } from "@/server/admin/workspaces";
import { json, parseBody, route } from "@/server/api/handler";
import { assignPlan } from "@/server/plans/requests";
import { requirePlatformAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const PUT = route(async (request, context) => {
  const admin = await requirePlatformAdmin();
  const { id } = await context.params;
  const body = await parseBody(
    request,
    z.object({
      planId: z.string().min(1).max(40),
      reason: reasonSchema.optional(),
      keepCustomLimits: z.boolean().optional(),
    }),
  );
  await assignPlan(admin, id, body.planId, {
    reason: body.reason,
    keepCustomLimits: body.keepCustomLimits,
    ip: await requestIpHash(),
  });
  return json({ ok: true });
});
