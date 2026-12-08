import { listAudit } from "@/server/admin/audit";
import { json, parseQuery, route } from "@/server/api/handler";
import { requirePlatformAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const GET = route(async (request) => {
  await requirePlatformAdmin();
  const query = parseQuery(
    request,
    z.object({
      workspaceId: z.string().optional(),
      action: z.string().optional(),
      actorUserId: z.string().optional(),
      targetId: z.string().optional(),
      q: z.string().max(100).optional(),
      from: z.string().max(10).optional(),
      to: z.string().max(10).optional(),
      cursor: z.string().optional(),
    }),
  );
  return json(await listAudit(query));
});
