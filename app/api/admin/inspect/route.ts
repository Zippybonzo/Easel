import { startInspect } from "@/server/admin/inspect";
import { requestIpHash } from "@/server/admin/ip";
import { json, parseBody, route } from "@/server/api/handler";
import { requirePlatformAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const POST = route(async (request) => {
  const admin = await requirePlatformAdmin();
  const input = await parseBody(
    request,
    z.object({
      workspaceId: z.string().min(1),
      subjectUserId: z.string().min(1),
      reason: z.string().trim().min(10).max(500),
    }),
  );
  return json(await startInspect(admin, input, await requestIpHash()));
});
