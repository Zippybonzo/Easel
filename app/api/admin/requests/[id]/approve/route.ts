import { requestIpHash } from "@/server/admin/ip";
import { approveRequest } from "@/server/admin/requests";
import { quotaSchema } from "@/server/admin/workspaces";
import { json, parseBody, route } from "@/server/api/handler";
import { requirePlatformAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const POST = route(async (request, context) => {
  const admin = await requirePlatformAdmin();
  const { id } = await context.params;
  const override = await parseBody(
    request,
    z.object({
      name: z.string().optional(),
      slug: z.string().optional(),
      quotas: quotaSchema.optional(),
    }),
  );
  return json(await approveRequest(admin, id, override, await requestIpHash()));
});
