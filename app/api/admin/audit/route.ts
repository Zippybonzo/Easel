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
      cursor: z.string().optional(),
    }),
  );
  return json(await listAudit(query));
});
