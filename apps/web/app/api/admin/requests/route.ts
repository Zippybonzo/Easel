import { listRequests, requestCounts, requestStatuses } from "@/server/admin/requests";
import { json, parseQuery, route } from "@/server/api/handler";
import { requireAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const GET = route(async (request) => {
  await requireAdmin("requests.read");
  const { status, q } = parseQuery(
    request,
    z.object({ status: z.enum(requestStatuses).optional(), q: z.string().max(100).optional() }),
  );
  const [requests, counts] = await Promise.all([
    listRequests(status ?? "pending", q),
    requestCounts(),
  ]);
  return json({ requests, counts });
});
