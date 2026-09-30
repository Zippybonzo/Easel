import { listRequests, requestStatuses } from "@/server/admin/requests";
import { json, parseQuery, route } from "@/server/api/handler";
import { requirePlatformAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const GET = route(async (request) => {
  await requirePlatformAdmin();
  const { status } = parseQuery(request, z.object({ status: z.enum(requestStatuses).optional() }));
  return json({ requests: await listRequests(status ?? "pending") });
});
